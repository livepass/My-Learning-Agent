import { Readable } from "node:stream";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	initializeLearnerStore,
	loadEvents,
	loadProfile,
	mutateProfile,
	recordEventAndUpdateProfile,
	setDiagnosisPolicy,
} from "../../memory/learner/profile-store.js";
import { createLearningEvidenceEvent } from "../../memory/learner/evidence.js";
import { diagnosisPayloadDigest, type DiagnosisDigestFields } from "../../shared/misconception-fold.js";
import type { LearningEvent, Misconception } from "../../memory/learner/types.js";
import type { RuntimePaths } from "../../runtime.js";
import { handleLearnerRoutes } from "./learner.js";

/**
 * E5.2-B3-P4 — the two learner-facing routes that explain a misconception.
 *
 * These run the real handler against a real learner store on a temp directory,
 * with evidence written through the production write path. The point is to pin
 * the *contract* the profile page depends on:
 *
 *   - the evidence view reports the fold's own counts and classification, not
 *     a re-derivation;
 *   - the summary route returns one entry per record, with the policy in force;
 *   - confirming a closure is accepted only while the server's proposal still
 *     stands, and a stale page gets a 409 instead of a write.
 */

const roots: string[] = [];
const CONCEPT = "concept_p4";
const MISCONCEPTION = "misc_p4";

async function makePaths(): Promise<RuntimePaths> {
	const root = await mkdtemp(join(tmpdir(), "inno-p4-evidence-"));
	roots.push(root);
	const dataDir = join(root, "data");
	const paths: RuntimePaths = {
		codeDir: root,
		configDir: join(root, "config"),
		configPath: join(root, "config", "config.json"),
		dataDir,
		learnerDataDir: join(dataDir, "learner"),
		sessionDir: join(dataDir, "sessions"),
		l2DataDir: join(dataDir, "l2"),
		l3DataDir: join(dataDir, "l3"),
		skillsDir: join(root, "skills"),
		workspaceDir: join(root, "workspace"),
		webDistDir: join(root, "web-dist"),
	};
	await mkdir(paths.learnerDataDir, { recursive: true });
	await mkdir(paths.sessionDir, { recursive: true });
	await initializeLearnerStore(paths.learnerDataDir);
	return paths;
}

afterEach(async () => {
	for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

interface Captured {
	status: number;
	body: any;
}

async function call(paths: RuntimePaths, method: string, url: string, body?: unknown): Promise<Captured> {
	let status = 0;
	let payload: unknown;
	const res: Record<string, unknown> = {
		destroyed: false,
		writableEnded: false,
		writeHead: (code: number) => { status = code; return res; },
		end: (value?: string) => {
			res.writableEnded = true;
			payload = value ? JSON.parse(value) : undefined;
			return res;
		},
	};
	const req = Readable.from([Buffer.from(JSON.stringify(body ?? {}))]) as IncomingMessage;
	req.headers = {};
	const handled = await handleLearnerRoutes(req, res as unknown as ServerResponse, method, url, { paths });
	expect(handled, `${method} ${url} must be handled by the learner domain`).toBe(true);
	return { status, body: payload };
}

async function seedRecord(status: Misconception["status"]): Promise<void> {
	await mutateProfile(join(roots[roots.length - 1]!, "data", "learner"), (profile) => {
		profile.knowledge_states = [{
			concept_id: CONCEPT,
			concept_name: "Python 赋值语义",
			domain: "python",
			mastery: 0.4,
			confidence: 0.5,
			stability: 0.2,
			evidence_ids: [],
			diagnosis: "",
			next_actions: [],
			origin: "derived",
		}];
		profile.misconceptions = [{
			misconception_id: MISCONCEPTION,
			concept_id: CONCEPT,
			description: "认为赋值会创建独立副本",
			status,
			severity: 0.5,
			confidence: 0.4,
			first_seen_at: "2026-11-01T00:00:00.000Z",
			last_seen_at: "2026-11-01T00:00:00.000Z",
			evidence_ids: [],
			origin_event_id: null,
			repair_strategy: "",
		}];
		return true;
	});
}

/** One diagnosis row, written the way the learning path writes it. */
function evidenceEvent(key: string, options: {
	verdict: "correct_understanding" | "misconception_present";
	item: string | null;
	hint?: 0 | 1 | 2 | 3;
}): LearningEvent {
	const event = createLearningEvidenceEvent("default", {
		concept_id: CONCEPT,
		kind: (options.hint ?? 0) > 0 ? "guided_recall" : "application",
		result: options.verdict === "misconception_present" ? "incorrect" : "correct",
		hint_level: options.hint ?? 0,
		evaluator: "rubric",
		evaluator_confidence: 0.8,
		dedupe_key: key,
	});
	const fields: DiagnosisDigestFields = {
		summary_version: 1,
		misconception_id: MISCONCEPTION,
		verdict: options.verdict,
		question_id: `q_${key}`,
		question_version: "1",
		attempt_id: `att_${key}`,
		item_key: options.item,
		plan_misconception_id: MISCONCEPTION,
		plan_question_id: `q_${key}`,
		plan_question_version: "1",
		material_conflict: false,
		unresolved_contradiction: false,
		revoked: false,
	};
	event.evidence!.diagnosis = { ...fields, payload_digest: diagnosisPayloadDigest(fields) };
	return event;
}

describe("GET /api/learner/profile/misconceptions/:id/evidence", () => {
	it("reports the fold's counts, classification and the policy in force", async () => {
		const paths = await makePaths();
		await seedRecord("active");
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await recordEventAndUpdateProfile(paths.learnerDataDir, evidenceEvent("a", {
			verdict: "correct_understanding", item: "stem:a",
		}));
		await recordEventAndUpdateProfile(paths.learnerDataDir, evidenceEvent("b", {
			verdict: "correct_understanding", item: "stem:b",
		}));

		const result = await call(
			paths,
			"GET",
			`/api/learner/profile/misconceptions/${MISCONCEPTION}/evidence?concept_id=${CONCEPT}`,
		);
		expect(result.status).toBe(200);
		expect(result.body.policy).toBe("suggest");
		expect(result.body.status).toBe("repairing");
		expect(result.body.proposed_resolved).toBe(true);
		expect(result.body.independent_item_count).toBe(2);
		expect(result.body.independent_items).toEqual(["stem:a", "stem:b"]);
		expect(result.body.rows).toHaveLength(2);
		expect(result.body.rows.map((row: { qualification: string }) => row.qualification))
			.toEqual(["independent_positive", "independent_positive"]);
		expect(result.body.last_verdict).toBe("correct_understanding");
		expect(result.body.description).toBe("认为赋值会创建独立副本");
	});

	it("a hinted correct is reported as guided, not as an independent item", async () => {
		const paths = await makePaths();
		await seedRecord("active");
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await recordEventAndUpdateProfile(paths.learnerDataDir, evidenceEvent("hinted", {
			verdict: "correct_understanding", item: "stem:hinted", hint: 1,
		}));

		const result = await call(
			paths,
			"GET",
			`/api/learner/profile/misconceptions/${MISCONCEPTION}/evidence?concept_id=${CONCEPT}`,
		);
		expect(result.status).toBe(200);
		expect(result.body.independent_item_count).toBe(0);
		expect(result.body.rows[0].qualification).toBe("guided_positive");
		expect(result.body.rows[0].hint_level).toBe(1);
		expect(result.body.rows[0].answer_revealed).toBe(false);
		// Under `suggest` one guided positive cannot produce a closure proposal.
		expect(result.body.proposed_resolved).toBe(false);
	});

	it("names an ambiguous record instead of picking one", async () => {
		const paths = await makePaths();
		await seedRecord("active");
		await mutateProfile(paths.learnerDataDir, (profile) => {
			profile.misconceptions.push({ ...profile.misconceptions[0]!, concept_id: "concept_other" });
			return true;
		});
		const result = await call(paths, "GET", `/api/learner/profile/misconceptions/${MISCONCEPTION}/evidence`);
		expect(result.status).toBe(409);
		expect(result.body.error).toBe("misconception_ambiguous");
	});

	it("a missing record is a 404, never an empty view", async () => {
		const paths = await makePaths();
		const result = await call(paths, "GET", "/api/learner/profile/misconceptions/misc_missing/evidence");
		expect(result.status).toBe(404);
	});
});

describe("GET /api/learner/misconceptions/evidence", () => {
	it("returns one summary entry per record and the policy once", async () => {
		const paths = await makePaths();
		await seedRecord("active");
		const result = await call(paths, "GET", "/api/learner/misconceptions/evidence");
		expect(result.status).toBe(200);
		expect(result.body.policy).toBe("off");
		expect(result.body.items).toHaveLength(1);
		expect(result.body.items[0]).toMatchObject({
			misconception_id: MISCONCEPTION,
			concept_id: CONCEPT,
			description: "认为赋值会创建独立副本",
			status: "active",
			proposed_resolved: false,
			independent_item_count: 0,
		});
	});
});

/** The proposal identity the page would echo, read from the evidence route. */
async function proposalIdFor(paths: RuntimePaths): Promise<string | undefined> {
	const result = await call(
		paths,
		"GET",
		`/api/learner/profile/misconceptions/${MISCONCEPTION}/evidence?concept_id=${CONCEPT}`,
	);
	return (result.body as { proposal_id?: string }).proposal_id;
}

describe("POST /api/learner/profile/misconceptions/:id/confirm-closure", () => {
	it("confirms a live proposal and writes the manual status", async () => {
		const paths = await makePaths();
		await seedRecord("active");
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await recordEventAndUpdateProfile(paths.learnerDataDir, evidenceEvent("a", {
			verdict: "correct_understanding", item: "stem:a",
		}));
		await recordEventAndUpdateProfile(paths.learnerDataDir, evidenceEvent("b", {
			verdict: "correct_understanding", item: "stem:b",
		}));

		// E5.2-B3-P4-R1: the confirmation names the proposal the page read.
		const proposalId = await proposalIdFor(paths);
		expect(typeof proposalId).toBe("string");
		const confirmed = await call(
			paths,
			"POST",
			`/api/learner/profile/misconceptions/${MISCONCEPTION}/confirm-closure`,
			{ concept_id: CONCEPT, description: "认为赋值会创建独立副本", proposal_id: proposalId },
		);
		expect(confirmed.status).toBe(200);
		expect(confirmed.body.changed).toBe(true);
		expect(confirmed.body.misconception.status).toBe("resolved");
		// The human owns the new status, and the proposal that justified it is gone.
		expect(confirmed.body.misconception.manual?.status).toBeDefined();
		expect(confirmed.body.misconception.diagnosis_state?.proposed_resolved).toBeUndefined();

		const profile = await loadProfile(paths.learnerDataDir);
		const stored = profile.misconceptions.find((item) => item.misconception_id === MISCONCEPTION)!;
		expect(stored.status).toBe("resolved");
		expect(stored.manual?.status?.edit).toBeGreaterThan(0);
	});

	it("refuses when the evidence no longer supports closure", async () => {
		const paths = await makePaths();
		await seedRecord("repairing");
		// No proposal: the fold never reached two distinct independent items.
		const refused = await call(
			paths,
			"POST",
			`/api/learner/profile/misconceptions/${MISCONCEPTION}/confirm-closure`,
			{ concept_id: CONCEPT, description: "认为赋值会创建独立副本", proposal_id: "mcp_000000000000000000000000" },
		);
		expect(refused.status).toBe(409);
		expect(refused.body.error).toBe("closure_not_supported");

		const profile = await loadProfile(paths.learnerDataDir);
		const stored = profile.misconceptions.find((item) => item.misconception_id === MISCONCEPTION)!;
		expect(stored.status).toBe("repairing");
		expect(stored.manual?.status).toBeUndefined();
	});

	it("refuses when the record's description changed under the page", async () => {
		const paths = await makePaths();
		await seedRecord("active");
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await recordEventAndUpdateProfile(paths.learnerDataDir, evidenceEvent("a", {
			verdict: "correct_understanding", item: "stem:a",
		}));
		await recordEventAndUpdateProfile(paths.learnerDataDir, evidenceEvent("b", {
			verdict: "correct_understanding", item: "stem:b",
		}));

		const proposalId = await proposalIdFor(paths);
		const refused = await call(
			paths,
			"POST",
			`/api/learner/profile/misconceptions/${MISCONCEPTION}/confirm-closure`,
			{ concept_id: CONCEPT, description: "另一句描述", proposal_id: proposalId },
		);
		expect(refused.status).toBe(409);
		expect(refused.body.error).toBe("misconception_identity_changed");
	});

	it("a proposal cleared by a target negative cannot be confirmed afterwards", async () => {
		const paths = await makePaths();
		await seedRecord("active");
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await recordEventAndUpdateProfile(paths.learnerDataDir, evidenceEvent("a", {
			verdict: "correct_understanding", item: "stem:a",
		}));
		await recordEventAndUpdateProfile(paths.learnerDataDir, evidenceEvent("b", {
			verdict: "correct_understanding", item: "stem:b",
		}));
		// The page read this proposal before the target negative landed.
		const staleProposalId = await proposalIdFor(paths);
		expect(typeof staleProposalId).toBe("string");
		// The learner's next verification sees the misconception again.
		await recordEventAndUpdateProfile(paths.learnerDataDir, evidenceEvent("c", {
			verdict: "misconception_present", item: "stem:c",
		}));

		const profile = await loadProfile(paths.learnerDataDir);
		const stored = profile.misconceptions.find((item) => item.misconception_id === MISCONCEPTION)!;
		expect(stored.status).toBe("active");
		expect(stored.diagnosis_state?.proposed_resolved).toBeUndefined();

		const refused = await call(
			paths,
			"POST",
			`/api/learner/profile/misconceptions/${MISCONCEPTION}/confirm-closure`,
			{ concept_id: CONCEPT, description: "认为赋值会创建独立副本", proposal_id: staleProposalId },
		);
		expect(refused.status).toBe(409);
		expect(refused.body.error).toBe("closure_not_supported");

		// The ledger is untouched: nothing was written by the refused confirmation.
		const events = await loadEvents(paths.learnerDataDir);
		expect(events).toHaveLength(3);
	});

	it("re-confirming an already resolved record reports no change", async () => {
		const paths = await makePaths();
		await seedRecord("resolved");
		const again = await call(
			paths,
			"POST",
			`/api/learner/profile/misconceptions/${MISCONCEPTION}/confirm-closure`,
			{ concept_id: CONCEPT, description: "认为赋值会创建独立副本", proposal_id: "mcp_000000000000000000000000" },
		);
		expect(again.status).toBe(200);
		expect(again.body.changed).toBe(false);
		expect(again.body.misconception.status).toBe("resolved");
	});
});
