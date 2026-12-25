import { Readable } from "node:stream";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CourseStore } from "../../courses/course-store.js";
import { LearningRecordStore } from "../../learning/record-store.js";
import { repairCycleIdentityOf, revalidateRepairTarget } from "../../learning/repair-target.js";
import {
	initializeLearnerStore,
	loadEvents,
	loadProfile,
	mutateProfile,
	recordEventAndUpdateProfile,
	setDiagnosisPolicy,
} from "../../memory/learner/profile-store.js";
import { createLearningEvent, type Misconception } from "../../memory/learner/types.js";
import type { RuntimePaths } from "../../runtime.js";
import { SessionMetaStore } from "../../shared/session-meta-store.js";
import { sessionArchiveMetadataPath } from "../session-archive-store.js";
import { handleLearnerRoutes } from "./learner.js";

/**
 * E5.2-B3-P4-R2 (P02/P03) — where a repair may be continued, and where not.
 *
 * These cases run the real handler, the real course store, the real learning
 * record store and a real learner store on a temp directory. They pin the
 * answers the profile card depends on:
 *
 *   - a normal invitation answers `available` with the server's own handle;
 *   - a manual status reset ends the cycle, so the old invitation is stale;
 *   - `policy: off` never offers a continuation;
 *   - a corrupt archive file is "unknown", never "not archived";
 *   - an archived conversation is reported as such.
 */

const roots: string[] = [];
const CONCEPT = "concept_r2";
const DESCRIPTION = "认为赋值会创建独立对象副本";
const SESSION = "sess_r2";

interface Env {
	paths: RuntimePaths;
	courseId: string;
	miscId: string;
	close: () => Promise<void>;
}

async function makeEnv(): Promise<Env> {
	const root = await mkdtemp(join(tmpdir(), "inno-r2-continuation-"));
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
	await mkdir(join(dataDir, "learning"), { recursive: true });
	await initializeLearnerStore(paths.learnerDataDir);

	const courses = new CourseStore({ dataDir });
	const course = await courses.createCourse({ title: "Python 基础" });
	const meta = new SessionMetaStore({ dataDir });
	const records = new LearningRecordStore({ dataDir, metaStore: meta });

	// Authoritative creation proof: the misconception must be traceable to a
	// server-written candidate event, otherwise a formal target refuses it and
	// the continuation would answer for an unrelated reason.
	// The policy must be written *before* the fixture marks anything as
	// `repairing`: `setDiagnosisPolicy` legitimately rebuilds the profile from
	// the ledger, and a rebuild discards a hand-written status. Setting it here
	// (with no misconception yet) makes every later call a no-op, so the fixture's
	// `repairing` stamp is the state the route actually reads.
	await setDiagnosisPolicy(paths.learnerDataDir, "suggest");

	await mutateProfile(paths.learnerDataDir, (profile) => {
		profile.knowledge_states = [{
			concept_id: CONCEPT,
			concept_name: "Python 赋值语义",
			domain: "python",
			course_id: course.course_id,
			mastery: 0.4,
			confidence: 0.5,
			stability: 0.2,
			evidence_ids: [],
			diagnosis: "",
			next_actions: [],
			origin: "derived",
		}];
		profile.misconceptions = [];
	});
	await recordEventAndUpdateProfile(paths.learnerDataDir, createLearningEvent(
		"default",
		"concept_explained",
		{ concept_ids: [CONCEPT], session_id: `s_${CONCEPT}` },
		{ concept: CONCEPT },
		{ misconception_candidates: [DESCRIPTION] },
	));

	let miscId = "";
	await mutateProfile(paths.learnerDataDir, (profile) => {
		const record = profile.misconceptions.find((item) => item.concept_id === CONCEPT)!;
		record.status = "repairing";
		// One counted independent item: the second verification is what is missing.
		record.diagnosis_state = {
			rule_version: 2,
			applied_seq: 0,
			cycle_items: ["stem:r2-a"],
			cycle_started_by_seq: null,
		};
		miscId = record.misconception_id;
	});

	await courses.bindSession({ courseId: course.course_id, sessionId: SESSION });
	await records.create(SESSION);

	return {
		paths,
		courseId: course.course_id,
		miscId,
		close: async () => {
			await records.close();
			await meta.close();
		},
	};
}

interface Captured {
	status: number;
	body: any;
}

async function call(env: Env, url: string): Promise<Captured> {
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
	const req = Readable.from([Buffer.from("{}")]) as IncomingMessage;
	req.headers = {};
	// Fresh instances per call: the route's reads must see the files on disk, not
	// an in-memory cache from an earlier case.
	const courses = new CourseStore({ dataDir: env.paths.dataDir });
	const meta = new SessionMetaStore({ dataDir: env.paths.dataDir });
	const records = new LearningRecordStore({ dataDir: env.paths.dataDir, metaStore: meta });
	try {
		const handled = await handleLearnerRoutes(req, res as unknown as ServerResponse, "GET", url, {
			paths: env.paths,
			courseStore: courses,
			learningRecordStore: records,
		});
		expect(handled, `GET ${url} must be handled by the learner domain`).toBe(true);
	} finally {
		await records.close();
		await meta.close();
	}
	return { status, body: payload };
}

/** Write the invitation a completed teaching turn would have stored. */
async function writeInvitation(
	env: Env,
	cycle: { started_by_seq: number | null; manual_edit: number | null } | null,
): Promise<string> {
	const offerId = `rto_${"a".repeat(24)}`;
	const record = {
		schema_version: 1,
		checkpoint: {
			schema_version: 1, session_id: SESSION, revision: 2, status: "active",
			step: "conversation", exposure_sequence: 0, updated_at: "2026-12-24T00:00:00.000Z",
		},
		questions: [],
		exposures: [],
		attempts: [],
		teaching_offer: {
			target_version: 1,
			misconception_id: env.miscId,
			concept_id: CONCEPT,
			course_id: env.courseId,
			description: DESCRIPTION,
			profile_version: 1,
			confirmed_at: "2026-12-20T00:00:00.000Z",
			source: "learner_selected",
			purpose: "repair",
			// `null` models an invitation written before R2, which carries no cycle
			// identity at all.
			...(cycle ? { cycle } : {}),
			offer_id: offerId,
			teaching_execution_id: "chat_fixture",
			teaching_session_id: SESSION,
			teaching_completed_at: "2026-12-20T00:01:00.000Z",
		},
	};
	await writeFile(
		join(env.paths.dataDir, "learning", `${SESSION}.json`),
		JSON.stringify(record, null, 2) + "\n",
		"utf-8",
	);
	return offerId;
}

async function setManualStatusEdit(env: Env, edit: number): Promise<void> {
	await mutateProfile(env.paths.learnerDataDir, (profile) => {
		const record = profile.misconceptions.find((item) => item.misconception_id === env.miscId)!;
		record.manual = { ...(record.manual ?? {}), status: { at_seq: 0, edit } };
	});
}

function continuationUrl(env: Env): string {
	return `/api/learner/misconceptions/${env.miscId}/repair-continuation?concept_id=${CONCEPT}`;
}

const live: Env[] = [];

async function freshEnv(): Promise<Env> {
	const env = await makeEnv();
	live.push(env);
	return env;
}

afterEach(async () => {
	for (const env of live.splice(0)) await env.close();
	for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe("repair continuation (P02/P03)", () => {
	it("G01: a valid invitation answers available with the server's own handle", async () => {
		const env = await freshEnv();
		await setDiagnosisPolicy(env.paths.learnerDataDir, "suggest");
		const offerId = await writeInvitation(env, { started_by_seq: null, manual_edit: null });

		const response = await call(env, continuationUrl(env));
		expect(response.status).toBe(200);
		expect(response.body).toMatchObject({
			availability: "available",
			reason: "teaching_invitation",
			session_id: SESSION,
			offer_id: offerId,
			action: "generate",
			independent_item_count: 1,
		});
	});

	it("G02: a missing archive file (first run) is not a reason to refuse", async () => {
		const env = await freshEnv();
		await setDiagnosisPolicy(env.paths.learnerDataDir, "suggest");
		await writeInvitation(env, { started_by_seq: null, manual_edit: null });

		const response = await call(env, continuationUrl(env));
		expect(response.body.availability).toBe("available");
	});

	it("G03: a corrupt archive file is unknown, so nothing is declared available", async () => {
		const env = await freshEnv();
		await setDiagnosisPolicy(env.paths.learnerDataDir, "suggest");
		await writeInvitation(env, { started_by_seq: null, manual_edit: null });
		await writeFile(sessionArchiveMetadataPath(env.paths.dataDir), "{not json", "utf-8");

		const response = await call(env, continuationUrl(env));
		expect(response.body).toMatchObject({ availability: "unavailable", reason: "session_unavailable" });
	});

	it("G04: an archived conversation is reported as archived, not as missing", async () => {
		const env = await freshEnv();
		await setDiagnosisPolicy(env.paths.learnerDataDir, "suggest");
		await writeInvitation(env, { started_by_seq: null, manual_edit: null });
		await writeFile(
			sessionArchiveMetadataPath(env.paths.dataDir),
			JSON.stringify({ [SESSION]: true }),
			"utf-8",
		);

		const response = await call(env, continuationUrl(env));
		expect(response.body).toMatchObject({ availability: "unavailable", reason: "invitation_unavailable" });
	});

	it("G05: the shipped off policy offers no continuation", async () => {
		const env = await freshEnv();
		await setDiagnosisPolicy(env.paths.learnerDataDir, "off");
		// The policy change rebuilds the profile from the ledger; restore the one
		// counted item so `policy_off` — not `not_repairing` — is what this
		// measures.
		await mutateProfile(env.paths.learnerDataDir, (profile) => {
			const record = profile.misconceptions.find((item) => item.misconception_id === env.miscId)!;
			record.status = "repairing";
			record.diagnosis_state = {
				rule_version: 2, applied_seq: 0, cycle_items: ["stem:r2-a"], cycle_started_by_seq: null,
			};
		});
		await writeInvitation(env, { started_by_seq: null, manual_edit: null });

		const response = await call(env, continuationUrl(env));
		expect(response.body).toMatchObject({ availability: "unavailable", reason: "policy_off" });
	});

	it("G06: a manual status reset ends the cycle, so the old invitation is refused", async () => {
		const env = await freshEnv();
		await setDiagnosisPolicy(env.paths.learnerDataDir, "suggest");
		// The invitation was confirmed before the human touched the status.
		await writeInvitation(env, { started_by_seq: null, manual_edit: null });
		await setManualStatusEdit(env, 2);

		const response = await call(env, continuationUrl(env));
		expect(response.body).toMatchObject({ availability: "unavailable", reason: "invitation_stale_cycle" });
	});

	it("G07: an invitation confirmed inside the current cycle still answers available", async () => {
		const env = await freshEnv();
		await setDiagnosisPolicy(env.paths.learnerDataDir, "suggest");
		await setManualStatusEdit(env, 2);
		await writeInvitation(env, { started_by_seq: null, manual_edit: 2 });

		const response = await call(env, continuationUrl(env));
		expect(response.body.availability).toBe("available");
	});

	it("G08: a record that already has two counted items offers nothing more", async () => {
		const env = await freshEnv();
		await setDiagnosisPolicy(env.paths.learnerDataDir, "suggest");
		await mutateProfile(env.paths.learnerDataDir, (profile) => {
			const record = profile.misconceptions.find((item) => item.misconception_id === env.miscId)!;
			record.diagnosis_state = {
				rule_version: 2, applied_seq: 0, cycle_items: ["stem:a", "stem:b"], cycle_started_by_seq: null,
			};
		});
		await writeInvitation(env, { started_by_seq: null, manual_edit: null });

		const response = await call(env, continuationUrl(env));
		expect(response.body).toMatchObject({ availability: "unavailable", reason: "evidence_sufficient" });
	});

	it("G09: an old handle cannot be accepted once the cycle moved", async () => {
		// Rule-level guard behind the accept route: it re-resolves the invitation
		// through `revalidateRepairTarget` → `sameRepairTarget`, which now compares
		// the frozen cycle identity. A direct POST of the old handle therefore
		// cannot bypass the cycle check.
		const env = await freshEnv();
		await writeInvitation(env, { started_by_seq: null, manual_edit: null });

		const before = await loadProfile(env.paths.learnerDataDir);
		const item = before.misconceptions.find(
			(entry: Misconception) => entry.misconception_id === env.miscId,
		)!;
		expect(repairCycleIdentityOf(item)).toEqual({ started_by_seq: null, manual_edit: null });

		await setManualStatusEdit(env, 3);
		const after = await loadProfile(env.paths.learnerDataDir);
		const events = await loadEvents(env.paths.learnerDataDir);
		const rechecked = revalidateRepairTarget({
			profile: after,
			events,
			offer: {
				target_version: 1,
				misconception_id: env.miscId,
				concept_id: CONCEPT,
				course_id: env.courseId,
				description: DESCRIPTION,
				profile_version: 1,
				confirmed_at: "2026-12-20T00:00:00.000Z",
				source: "learner_selected",
				purpose: "repair",
				cycle: { started_by_seq: null, manual_edit: null },
			},
			course_id: env.courseId,
			now: new Date("2026-12-24T00:00:00.000Z"),
		});
		expect(rechecked.status).toBe("refused");
		if (rechecked.status === "refused") expect(rechecked.code).toBe("target_changed");
	});

	it("G10: a legacy invitation (no cycle) survives only while the record never restarted", async () => {
		// F02: an invitation written before R2 cannot say which repair round it
		// belongs to. It stays usable on an untouched record, and is refused the
		// moment a human reset the status — the case the independent check found
		// still answering `available` after active → repairing.
		const untouched = await freshEnv();
		await setDiagnosisPolicy(untouched.paths.learnerDataDir, "suggest");
		await writeInvitation(untouched, null);
		const first = await call(untouched, continuationUrl(untouched));
		expect(first.body.availability).toBe("available");

		const reset = await freshEnv();
		await setDiagnosisPolicy(reset.paths.learnerDataDir, "suggest");
		await writeInvitation(reset, null);
		// The human reset the status; the old invitation can no longer prove which
		// cycle it belongs to.
		await setManualStatusEdit(reset, 2);
		const second = await call(reset, continuationUrl(reset));
		expect(second.body).toMatchObject({ availability: "unavailable", reason: "invitation_stale_cycle" });
	});

	it("G11: a cycle-stamped invitation is still refused after a manual edit", async () => {
		const env = await freshEnv();
		await setDiagnosisPolicy(env.paths.learnerDataDir, "suggest");
		await writeInvitation(env, { started_by_seq: null, manual_edit: null });
		await setManualStatusEdit(env, 2);

		const response = await call(env, continuationUrl(env));
		expect(response.body).toMatchObject({ availability: "unavailable", reason: "invitation_stale_cycle" });
	});
});
