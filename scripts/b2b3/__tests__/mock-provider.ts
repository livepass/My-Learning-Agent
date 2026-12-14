import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";

/**
 * E5.2-B2-B3-R2 — a local OpenAI-compatible provider for integration tests.
 *
 * It records what it actually received: count, order, a prompt hash and the
 * reply it gave. The runner's ledger is compared against *this*, not against
 * itself, so a test can prove the two agree — and that an unauthorized run sent
 * zero requests.
 *
 * Replies are derived from the prompt text (the production prompt builder's
 * markers), so the test does not need to know which case is which.
 */

export interface MockRequest {
	index: number;
	path: string;
	prompt_sha256: string;
	kind: "plan" | "e1" | "e0" | "e2";
	at: string;
	/** The parsed request body, so a test can assert what parameters were sent. */
	body: Record<string, unknown>;
}

export interface MockProviderOptions {
	/** Fail this many requests (by ordinal, 1-based) with HTTP 500. */
	failAt?: Set<number>;
	/** Return this many requests with an unparseable body. */
	garbageAt?: Set<number>;
	/** Truncate the reply at this ordinal (finish_reason "length"). */
	truncateAt?: Set<number>;
	/** Hold the reply past the client's timeout at this ordinal (no response). */
	timeoutAt?: Set<number>;
	/** Answer with this HTTP status (e.g. 401 for a bad credential). */
	statusAt?: Map<number, number>;
	/** The exact error body for a forced status, e.g. a provider error code. */
	errorBodyAt?: Map<number, string>;
	/** Model id to report in the response body; the config asks for another. */
	reportModel?: string;
}

export interface MockProvider {
	url: string;
	requests: MockRequest[];
	/** The exact prompt text for each request hash, so a test can inspect it. */
	promptsByHash: Map<string, string>;
	close: () => Promise<void>;
}

function classify(prompt: string): "plan" | "e1" | "e0" | "e2" {
	if (prompt.includes("诊断设计助手")) return "plan";
	if (prompt.includes("评分与诊断助手")) return "e1";
	if (prompt.includes("专项诊断观察")) return "e2";
	return "e0";
}

function sha256Hex(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

function quoteFromPrompt(prompt: string): string {
	const start = prompt.indexOf("<<<STUDENT_ANSWER\n");
	const end = prompt.indexOf("\nSTUDENT_ANSWER>>>");
	if (start < 0 || end < 0) return "";
	const answer = prompt.slice(start + "<<<STUDENT_ANSWER\n".length, end).trim();
	return answer.slice(0, 20);
}

function criteriaFromPrompt(prompt: string): Array<{ criterion_id: string; judgment: string; explanation: string }> {
	const start = prompt.indexOf("<<<RUBRIC\n");
	const end = prompt.indexOf("\nRUBRIC>>>");
	if (start < 0 || end < 0) return [];
	return prompt.slice(start + "<<<RUBRIC\n".length, end)
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.startsWith("- "))
		.map((line) => {
			const id = line.slice(2).split("：")[0]!.trim();
			return { criterion_id: id, judgment: "met", explanation: "mock" };
		});
}

function indicatorsFromPrompt(prompt: string): string[] {
	const start = prompt.indexOf("<<<DIAGNOSTIC_PLAN\n");
	const end = prompt.indexOf("\nDIAGNOSTIC_PLAN>>>");
	if (start < 0 || end < 0) return [];
	const block = prompt.slice(start, end);
	return block.split("\n")
		.filter((line) => /^- \S+（(正确理解|误区)）：/u.test(line))
		.map((line) => line.slice(2).split("（")[0]!.trim());
}

/** A plan proposal that satisfies `validateDiagnosticPlan` for any target. */
function planReply(prompt: string): string {
	const target = prompt.includes("目标误区：")
		? prompt.split("目标误区：")[1]!.split("\n")[0]!.trim()
		: "目标误区";
	return JSON.stringify({
		correct_understanding_indicators: [
			{ indicator_id: "c_main", side: "correct_understanding", description: "给出与参考答案一致的核心判断或结果" },
			{ indicator_id: "c_reason", side: "correct_understanding", description: "说明支撑该判断的机制或规则" },
		],
		misconception_indicators: [
			{ indicator_id: "m_target", side: "misconception", description: target },
		],
		evidence_groups: [
			{ group_id: "g_main", purpose: "required_correct_understanding", indicator_ids: ["c_main"], matching: "any" },
			{ group_id: "g_reason", purpose: "required_correct_understanding", indicator_ids: ["c_reason"], matching: "any" },
			{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_target"], matching: "any" },
		],
	});
}

function scoringReply(prompt: string, kind: "e0" | "e1" | "e2"): string {
	const criteria = criteriaFromPrompt(prompt);
	const quote = quoteFromPrompt(prompt);
	const base = { result: "correct", feedback: "mock", criteria };
	if (kind === "e0") return JSON.stringify(base);
	if (kind === "e1") {
		return JSON.stringify({
			ordinary_assessment: base,
			diagnosis: { verdict: "correct_understanding", explanation: "mock", evidence_quotes: [quote] },
		});
	}
	const indicators = indicatorsFromPrompt(prompt);
	const judgments = indicators.map((id) => (
		id.startsWith("m_")
			? { indicator_id: id, judgment: "not_observed", form: "not_observed" }
			: { indicator_id: id, judgment: "supported", form: "verbatim_quote", quote }
	));
	return JSON.stringify({ ...base, diagnostic_observations: { judgments } });
}

export async function startMockProvider(options: MockProviderOptions = {}): Promise<MockProvider> {
	const requests: MockRequest[] = [];
	const promptsByHash = new Map<string, string>();
	let ordinal = 0;
	const server: Server = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			ordinal += 1;
			let prompt = "";
			let parsedBody: Record<string, unknown> = {};
			try {
				const parsed = JSON.parse(body) as { messages?: Array<{ content?: string }> };
				prompt = parsed.messages?.[0]?.content ?? "";
				parsedBody = parsed as Record<string, unknown>;
			} catch {
				prompt = body;
			}
			const kind = classify(prompt);
			const hash = sha256Hex(prompt);
			promptsByHash.set(hash, prompt);
			requests.push({
				index: ordinal,
				path: req.url ?? "/",
				prompt_sha256: hash,
				kind,
				at: new Date().toISOString(),
				body: parsedBody,
			});
			if (options.timeoutAt?.has(ordinal)) {
				// Hold the connection open; the client's AbortController fires.
				return;
			}
			const forced = options.statusAt?.get(ordinal);
			if (forced !== undefined) {
				res.writeHead(forced, { "Content-Type": "application/json" });
				res.end(options.errorBodyAt?.get(ordinal) ?? JSON.stringify({ error: { message: `mock status ${forced}`, type: "mock_error" } }));
				return;
			}
			if (options.failAt?.has(ordinal)) {
				res.writeHead(500, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "mock failure" }));
				return;
			}
			let content = kind === "plan" ? planReply(prompt) : scoringReply(prompt, kind);
			if (options.garbageAt?.has(ordinal)) content = "not json at all";
			const truncated = options.truncateAt?.has(ordinal) === true;
			if (truncated) content = content.slice(0, Math.max(1, Math.floor(content.length / 2)));
			// A realistic usage object: reasoning tokens are reported under
			// `completion_tokens_details`, which is the shape the runner reads.
			const reasoning = Math.floor(content.length / 10);
			res.writeHead(200, {
				"Content-Type": "application/json",
				"x-request-id": `req_mock_${String(ordinal).padStart(4, "0")}`,
			});
			res.end(JSON.stringify({
				model: options.reportModel ?? "mock-model",
				choices: [{ message: { content }, finish_reason: truncated ? "length" : "stop" }],
				usage: {
					prompt_tokens: prompt.length,
					completion_tokens: content.length + reasoning,
					total_tokens: prompt.length + content.length + reasoning,
					completion_tokens_details: { reasoning_tokens: reasoning },
				},
			}));
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as { port: number }).port;
	return {
		url: `http://127.0.0.1:${port}/v1`,
		requests,
		promptsByHash,
		close: async () => {
			server.closeAllConnections();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}
