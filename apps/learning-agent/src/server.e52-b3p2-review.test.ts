import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DIAGNOSTIC_PLAN_PROPOSAL } from "./learning/diagnostic-fixture.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

/**
 * E5.2-B3-P2 — the review entry, over real HTTP.
 *
 * A closed misconception can now be reviewed: the learner names it, the server
 * re-resolves it through the same trust entry as a repair target, and the frozen
 * target carries `purpose: "review"`. What this proves is the boundary, not the
 * model: a live record is refused a review, a closed one is refused a repair,
 * and an ordinary question cannot borrow either.
 */

const execFileAsync = promisify(execFile);

const CONCEPT = "concept_a";
const DESCRIPTION = "把赋值当作创建独立副本";

const ANSWER = {
	prompt: "请解释 Python 中变量赋值与对象复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到对象，复制创建新的对象。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["先想想两个名字指向什么"],
};

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
let courseId: string;
let sessionId: string;
let misconceptionId: string;

const request = (path: string, options?: RequestInit) =>
	fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(60_000) });
const post = (path: string, body?: unknown) =>
	request(path, {
		method: "POST",
		...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
	});
const patch = (path: string, body: unknown) =>
	request(path, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function sseChunk(content: string, finish: string | null): string {
	return JSON.stringify({
		id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy",
		choices: [{ index: 0, delta: content ? { role: "assistant", content } : {}, finish_reason: finish }],
	});
}

async function startServer(): Promise<void> {
	child = spawn(process.execPath, [
		"--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home,
		"--config-dir", join(home, "config"),
		"--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"),
		"--skills-dir", join(home, "skills"),
		"--port", String(port),
	], { cwd: process.cwd(), stdio: "ignore" });
	const deadline = Date.now() + 80_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("B3-P2 server exited before readiness");
		try {
			if ((await request("/health")).ok) return;
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("B3-P2 server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

/** Seed one trusted misconception through the production L1 write path. */
async function seedLearnerStore(course: string): Promise<string> {
	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const script = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR;
const courseId = process.env.SEED_COURSE;
const concept = ${JSON.stringify(CONCEPT)};
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [{
		concept_id: concept, concept_name: "Python 变量赋值与复制", domain: "python", course_id: courseId,
		mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [],
		diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
	}];
	profile.misconceptions = [];
});
await recordEventAndUpdateProfile(dir, createLearningEvent(
	"default", "concept_explained",
	{ concept_ids: [concept], session_id: "s_" + concept },
	{ concept },
	{ misconception_candidates: [${JSON.stringify(DESCRIPTION)}] },
));
const profile = await loadProfile(dir);
process.stdout.write(profile.misconceptions[0].misconception_id);
`;
	const { stdout } = await execFileAsync(process.execPath, [
		"--import", "tsx", "--input-type=module", "-e", script,
	], {
		cwd: process.cwd(),
		timeout: 90_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE: course },
	});
	return stdout.trim();
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-b3p2-http-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			const isVerification = body.includes("本次针对性验证");
			const payload = isVerification ? { ...ANSWER, diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL } : ANSWER;
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			const text = JSON.stringify(payload);
			res.write(`data: ${sseChunk(text.slice(0, 120), null)}\n\n`);
			res.write(`data: ${sseChunk(text.slice(120), null)}\n\n`);
			res.write(`data: ${sseChunk("", "stop")}\n\n`);
			res.end("data: [DONE]\n\n");
		});
	});
	await new Promise<void>((yes) => provider.listen(0, "127.0.0.1", yes));
	const providerPort = (provider.address() as { port: number }).port;
	const allocator = createServer();
	await new Promise<void>((yes) => allocator.listen(0, "127.0.0.1", yes));
	port = (allocator.address() as { port: number }).port;
	await new Promise<void>((yes) => allocator.close(() => yes()));

	await mkdir(join(home, "config"), { recursive: true });
	await writeFile(join(home, "config", "config.json"), JSON.stringify({
		providers: { fixture: { baseUrl: `http://127.0.0.1:${providerPort}`, apiKey: "fixture", models: [{ id: "dummy" }] } },
		memory: { l1Enabled: true, l2Enabled: false, l3Enabled: false },
	}));

	await startServer();
	const course = await post("/api/courses", { title: "Python 基础" });
	expect(course.status).toBe(201);
	courseId = ((await course.json()) as { course_id: string }).course_id;
	const plan = await post(`/api/courses/${courseId}/plans`, {
		title: "变量与复制",
		status: "active",
		stages: [{ title: "基础", tasks: [{ title: "读一段材料" }] }],
	});
	expect(plan.status).toBe(201);
	const started = await post(`/api/courses/${courseId}/learning/start`, {});
	expect([200, 201]).toContain(started.status);
	sessionId = ((await started.json()) as { session: { session_id: string } }).session.session_id;
	await stopServer();

	misconceptionId = await seedLearnerStore(courseId);
	await startServer();
}, 300_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-b3p2-http-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 60_000);

describe("review entry", { timeout: 120_000 }, () => {
	it("refuses to review a live record", async () => {
		const response = await post(`/api/sessions/${sessionId}/learning/review-target`, {
			misconception_id: misconceptionId,
			concept_id: CONCEPT,
		});
		expect(response.status).toBe(409);
		expect(((await response.json()) as { error: string }).error).toBe("not_reviewable");
	});

	it("accepts the review of a closed record, and only as a review", async () => {
		const closed = await patch(
			`/api/learner/profile/misconceptions/${encodeURIComponent(misconceptionId)}?concept_id=${encodeURIComponent(CONCEPT)}`,
			{ status: "resolved" },
		);
		expect(closed.status).toBe(200);

		// The repair endpoint only accepts a teaching invitation, and a closed
		// record can never produce one — that is why it cannot be repaired.
		const repair = await post(`/api/sessions/${sessionId}/learning/repair-target`, {
			misconception_id: misconceptionId,
		});
		expect(repair.status).toBe(400);
		expect(((await repair.json()) as { error: string }).error).toBe("invalid_request");

		const review = await post(`/api/sessions/${sessionId}/learning/review-target`, {
			misconception_id: misconceptionId,
			concept_id: CONCEPT,
		});
		expect(review.status).toBe(200);
		const body = (await review.json()) as { offer: { offer_id: string; purpose: string; misconception_id: string } };
		expect(body.offer.purpose).toBe("review");
		expect(body.offer.misconception_id).toBe(misconceptionId);
		expect(body.offer.offer_id).toMatch(/^rto_[0-9a-f]{24}$/);
	});

	it("a review target cannot be generated as an ordinary question", async () => {
		const review = await post(`/api/sessions/${sessionId}/learning/review-target`, {
			misconception_id: misconceptionId,
			concept_id: CONCEPT,
		});
		expect(review.status).toBe(200);
		const offerId = ((await review.json()) as { offer: { offer_id: string } }).offer.offer_id;

		// An ordinary request carries no repair offer, so the verification gate
		// never runs and the question is not a verification of anything.
		const ordinary = await post(`/api/sessions/${sessionId}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT,
			request_id: "req_review_ordinary",
			expected_revision: 1,
			allow_model_fallback: true,
		});
		expect(ordinary.status).toBe(200);
		const body = (await ordinary.json()) as { question: Record<string, unknown> };
		expect(body.question.verification).toBeUndefined();
		expect(offerId).toMatch(/^rto_/);
	});
});
