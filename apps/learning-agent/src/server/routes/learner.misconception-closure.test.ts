import { Readable } from "node:stream";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	initializeLearnerStore,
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
 * E5.2-B3-P4-R1 — confirming a closure is bound to *one* repair cycle.
 *
 * F01: `proposed_resolved: true` alone cannot tell cycle 1 from cycle 2. A page
 * that read proposal P1, then saw a target negative and a new P2, used to be
 * able to confirm with its stale state and close the record on evidence it never
 * showed. The route must refuse it.
 *
 * F02: a freeze (broken diagnosis digest) stops the fold, so a proposal recorded
 * before the break is no longer actionable. Hiding the button in the page is not
 * the guarantee; the server must refuse on its own.
 */

const roots: string[] = [];
const CONCEPT = "concept_closure";
const MISCONCEPTION = "misc_closure";
const DESCRIPTION = "认为赋值会创建独立对象副本";

async function makePaths(): Promise<RuntimePaths> {
	const root = await mkdtemp(join(tmpdir(), "inno-p4r1-closure-"));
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

const confirmPath = `/api/learner/profile/misconceptions/${MISCONCEPTION}/confirm-closure`;

async function seedRecord(status: Misconception["status"] = "active"): Promise<void> {
	const dir = join(roots[roots.length - 1]!, "data", "learner");
	await mutateProfile(dir, (profile) => {
		profile.knowledge_states = [{
			concept_id: CONCEPT,
			concept_name: "Python 对象引用",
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
			description: DESCRIPTION,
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

function evidenceEvent(key: string, options: {
	verdict: "correct_understanding" | "misconception_present";
	item: string | null;
	hint?: 0 | 1 | 2 | 3;
	/** Rewrite the stored verdict after digesting: a hand-edited / half-written row. */
	tamper?: boolean;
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
	if (options.tamper) event.evidence!.diagnosis.verdict = "partial_understanding";
	return event;
}

async function writeEvidence(key: string, options: Parameters<typeof evidenceEvent>[1]): Promise<void> {
	const dir = join(roots[roots.length - 1]!, "data", "learner");
	await recordEventAndUpdateProfile(dir, evidenceEvent(key, options));
}

async function readEvidence(paths: RuntimePaths, concept = CONCEPT): Promise<Captured> {
	return call(
		paths,
		"GET",
		`/api/learner/profile/misconceptions/${MISCONCEPTION}/evidence?concept_id=${concept}`,
	);
}

async function readProfile(paths: RuntimePaths): Promise<Record<string, any>> {
	return (await loadProfile(paths.learnerDataDir)) as unknown as Record<string, any>;
}

/** A and B: two distinct independent items, which is what a proposal needs. */
async function buildProposal(prefix: string): Promise<void> {
	await writeEvidence(`${prefix}_a`, { verdict: "correct_understanding", item: `stem:${prefix}-a` });
	await writeEvidence(`${prefix}_b`, { verdict: "correct_understanding", item: `stem:${prefix}-b` });
}

describe("F01 — a closure confirmation is bound to one repair cycle", () => {
	it("F01-01/F01-03/F01-04: a stale cycle's proposal is refused after a new cycle formed", async () => {
		const paths = await makePaths();
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await seedRecord();
		await buildProposal("c1");

		const first = await readEvidence(paths);
		expect(first.body.proposed_resolved).toBe(true);
		expect(typeof first.body.proposal_id).toBe("string");
		const staleProposalId = first.body.proposal_id as string;

		// The learner's next verification sees the misconception again: cycle 1 ends.
		await writeEvidence("neg", { verdict: "misconception_present", item: "stem:neg" });
		const afterNegative = await readEvidence(paths);
		expect(afterNegative.body.proposed_resolved).toBe(false);
		expect(afterNegative.body.proposal_id).toBeUndefined();

		// A new cycle forms and proposes again.
		await buildProposal("c2");
		const second = await readEvidence(paths);
		expect(second.body.proposed_resolved).toBe(true);
		expect(typeof second.body.proposal_id).toBe("string");
		expect(second.body.proposal_id).not.toBe(staleProposalId);

		// A page opened in cycle 1 posts the proposal it saw.
		const stale = await call(paths, "POST", confirmPath, {
			concept_id: CONCEPT,
			description: DESCRIPTION,
			proposal_id: staleProposalId,
		});
		expect(stale.status).toBe(409);
		expect(stale.body.error).toBe("closure_proposal_stale");

		const profile = await readProfile(paths);
		const stored = (profile.misconceptions as Misconception[])[0]!;
		expect(stored.status).toBe("repairing");
		expect(stored.manual?.status).toBeUndefined();

		// The current proposal is still confirmable.
		const current = await call(paths, "POST", confirmPath, {
			concept_id: CONCEPT,
			description: DESCRIPTION,
			proposal_id: second.body.proposal_id,
		});
		expect(current.status).toBe(200);
		expect(current.body.changed).toBe(true);
		expect(current.body.misconception.status).toBe("resolved");
	});

	it("F01-11: a missing or forged proposal id is refused", async () => {
		const paths = await makePaths();
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await seedRecord();
		await buildProposal("f");

		const missing = await call(paths, "POST", confirmPath, {
			concept_id: CONCEPT,
			description: DESCRIPTION,
		});
		expect(missing.status).toBe(400);
		expect(missing.body.error).toBe("invalid_request");

		const forged = await call(paths, "POST", confirmPath, {
			concept_id: CONCEPT,
			description: DESCRIPTION,
			proposal_id: "mcp_000000000000000000000000",
		});
		expect(forged.status).toBe(409);
		expect(forged.body.error).toBe("closure_proposal_stale");

		const profile = await readProfile(paths);
		expect((profile.misconceptions as Misconception[])[0]!.status).toBe("repairing");
	});

	it("F01-02: confirming the same proposal twice changes nothing the second time", async () => {
		const paths = await makePaths();
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await seedRecord();
		await buildProposal("i");
		const proposalId = (await readEvidence(paths)).body.proposal_id as string;

		const first = await call(paths, "POST", confirmPath, {
			concept_id: CONCEPT,
			description: DESCRIPTION,
			proposal_id: proposalId,
		});
		expect(first.status).toBe(200);
		const stamp = (await readProfile(paths)).misconceptions[0].manual?.status;

		const again = await call(paths, "POST", confirmPath, {
			concept_id: CONCEPT,
			description: DESCRIPTION,
			proposal_id: proposalId,
		});
		expect(again.status).toBe(200);
		expect(again.body.changed).toBe(false);
		const after = await readProfile(paths);
		expect(after.misconceptions[0].manual?.status).toEqual(stamp);
	});

	it("F01-05: a changed description refuses the confirmation", async () => {
		const paths = await makePaths();
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await seedRecord();
		await buildProposal("d");
		const proposalId = (await readEvidence(paths)).body.proposal_id as string;

		const changed = await call(paths, "POST", confirmPath, {
			concept_id: CONCEPT,
			description: "另一句描述",
			proposal_id: proposalId,
		});
		expect(changed.status).toBe(409);
		expect(changed.body.error).toBe("misconception_identity_changed");
	});

	it("F01-07: a manual status edit invalidates the proposal a page read earlier", async () => {
		const paths = await makePaths();
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await seedRecord();
		await buildProposal("m");
		const proposalId = (await readEvidence(paths)).body.proposal_id as string;

		// The learner edits the record by hand instead of confirming.
		const patched = await call(
			paths,
			"PATCH",
			`/api/learner/profile/misconceptions/${MISCONCEPTION}?concept_id=${CONCEPT}`,
			{ repair_strategy: "用最小复现对比两个名字的 id" },
		);
		expect(patched.status).toBe(200);

		const stale = await call(paths, "POST", confirmPath, {
			concept_id: CONCEPT,
			description: DESCRIPTION,
			proposal_id: proposalId,
		});
		expect(stale.status).toBe(409);
		// A manual edit drops the stored proposal (`withoutStaleClosureProposal`),
		// so the server truthfully reports "no proposal to confirm" rather than
		// "this id belongs to another cycle". Both are safe refusals; what the
		// case pins is that the earlier page cannot close on its stale read.
		expect(stale.body.error).toBe("closure_not_supported");
		const after = await readProfile(paths);
		expect((after.misconceptions as Misconception[])[0]!.status).toBe("repairing");
	});

	it("F01-08: two pages confirming the same proposal write one closure", async () => {
		const paths = await makePaths();
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await seedRecord();
		await buildProposal("x");
		const proposalId = (await readEvidence(paths)).body.proposal_id as string;
		const body = { concept_id: CONCEPT, description: DESCRIPTION, proposal_id: proposalId };

		const [left, right] = await Promise.all([
			call(paths, "POST", confirmPath, body),
			call(paths, "POST", confirmPath, body),
		]);
		expect([left.status, right.status]).toEqual([200, 200]);
		// Exactly one of them changed the record.
		expect([left.body.changed, right.body.changed].filter(Boolean)).toHaveLength(1);
		const profile = await readProfile(paths);
		expect((profile.misconceptions as Misconception[])[0]!.status).toBe("resolved");
	});
});

describe("F02 — a frozen fold has no confirmable proposal", () => {
	it("F02-03/F02-07: a proposal recorded before a broken row cannot be confirmed", async () => {
		const paths = await makePaths();
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await seedRecord();
		await buildProposal("p");

		const before = await readEvidence(paths);
		expect(before.body.proposed_resolved).toBe(true);
		const proposalId = before.body.proposal_id as string;

		// The third diagnosis row fails its own digest: the fold freezes at seq 3.
		await writeEvidence("broken", { verdict: "correct_understanding", item: "stem:broken", tamper: true });

		const after = await readEvidence(paths);
		expect(after.body.integrity_error_seq).toBe(3);
		// The freeze does not invent a new proposal, and it withdraws the old one.
		expect(after.body.proposed_resolved).toBe(false);
		expect(after.body.proposal_id).toBeUndefined();

		const refused = await call(paths, "POST", confirmPath, {
			concept_id: CONCEPT,
			description: DESCRIPTION,
			proposal_id: proposalId,
		});
		expect(refused.status).toBe(409);
		expect(refused.body.error).toBe("closure_not_supported");

		const profile = await readProfile(paths);
		const stored = (profile.misconceptions as Misconception[])[0]!;
		expect(stored.status).toBe("repairing");
		expect(stored.manual?.status).toBeUndefined();
		// The freeze is recorded, not erased: the boundary stays for a maintainer.
		expect(stored.diagnosis_state?.integrity_error_seq).toBe(3);
	});

	it("F02-08: an unrelated record stays confirmable while another is frozen", async () => {
		const paths = await makePaths();
		await setDiagnosisPolicy(paths.learnerDataDir, "suggest");
		await seedRecord();
		await buildProposal("a");

		// A second record on another concept, with its own proposal.
		const otherConcept = "concept_other";
		const otherId = "misc_other";
		const otherDescription = "认为字符串拼接会修改原字符串";
		await mutateProfile(paths.learnerDataDir, (profile) => {
			profile.knowledge_states.push({ ...profile.knowledge_states[0]!, concept_id: otherConcept });
			profile.misconceptions.push({
				...profile.misconceptions[0]!,
				misconception_id: otherId,
				concept_id: otherConcept,
				description: otherDescription,
				status: "repairing",
			});
			return true;
		});
		const writeOther = async (key: string, item: string) => {
			const event = createLearningEvidenceEvent("default", {
				concept_id: otherConcept,
				kind: "application",
				result: "correct",
				evaluator: "rubric",
				evaluator_confidence: 0.8,
				dedupe_key: key,
			});
			const fields: DiagnosisDigestFields = {
				summary_version: 1,
				misconception_id: otherId,
				verdict: "correct_understanding",
				question_id: `q_${key}`,
				question_version: "1",
				attempt_id: `att_${key}`,
				item_key: item,
				plan_misconception_id: otherId,
				plan_question_id: `q_${key}`,
				plan_question_version: "1",
				material_conflict: false,
				unresolved_contradiction: false,
				revoked: false,
			};
			event.evidence!.diagnosis = { ...fields, payload_digest: diagnosisPayloadDigest(fields) };
			await recordEventAndUpdateProfile(paths.learnerDataDir, event);
		};
		await writeOther("o_a", "stem:o-a");
		await writeOther("o_b", "stem:o-b");

		// Freeze only the first record's history.
		await writeEvidence("broken", { verdict: "correct_understanding", item: "stem:broken", tamper: true });

		const other = await call(
			paths,
			"GET",
			`/api/learner/profile/misconceptions/${otherId}/evidence?concept_id=${otherConcept}`,
		);
		expect(other.body.integrity_error_seq).toBeUndefined();
		expect(other.body.proposed_resolved).toBe(true);

		const confirmed = await call(paths, "POST", `/api/learner/profile/misconceptions/${otherId}/confirm-closure`, {
			concept_id: otherConcept,
			description: otherDescription,
			proposal_id: other.body.proposal_id,
		});
		expect(confirmed.status).toBe(200);
		expect(confirmed.body.misconception.status).toBe("resolved");
	});
});
