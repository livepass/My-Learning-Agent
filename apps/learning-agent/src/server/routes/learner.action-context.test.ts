import { Readable } from "node:stream";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mutateProfile } from "../../memory/learner/profile-store.js";
import type { KnowledgeState, Misconception } from "../../memory/learner/types.js";
import type { Course } from "../../courses/types.js";
import type { CourseStore } from "../../courses/course-store.js";
import type { RuntimePaths } from "../../runtime.js";
import { handleLearnerRoutes } from "./learner.js";

/**
 * E5.1 — `POST /api/learner/action-context` is the confirmation screen's only
 * source of truth. It must re-evaluate the rules, return the stored course and
 * concept, and never write anything. These tests run the real handler against a
 * real learner store; only the course store is a stub (it is a read here).
 */

const roots: string[] = [];

async function makePaths(): Promise<RuntimePaths> {
	const root = await mkdtemp(join(tmpdir(), "inno-e51-action-"));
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
	return paths;
}

afterEach(async () => {
	for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

function state(overrides: Partial<KnowledgeState> = {}): KnowledgeState {
	return {
		concept_id: "concept_aaaabbbbcccc",
		concept_name: "significant 与 important 的语境区别",
		domain: "english",
		course_id: "course_english",
		mastery: 0.4,
		confidence: 0.5,
		stability: 0.2,
		evidence_ids: ["ev_1"],
		diagnosis: "证据不足",
		next_actions: [],
		origin: "derived",
		state_label: "fragile",
		...overrides,
	};
}

const MISCONCEPTION: Misconception = {
	misconception_id: "misc_1",
	concept_id: "concept_aaaabbbbcccc",
	description: "把 significant 当成 important 的同义强调",
	status: "active",
	severity: 0.8,
	confidence: 0.6,
	first_seen_at: "2026-11-01T00:00:00.000Z",
	last_seen_at: "2026-11-20T00:00:00.000Z",
	evidence_ids: ["ev_1"],
	repair_strategy: "对比语境",
};

function store(status: Course["status"] = "in_progress"): CourseStore {
	return {
		getCourse: async (id: string) => (id === "course_english"
			? {
				course_id: "course_english",
				title: "英语同义替换",
				description: "",
				status,
				created_at: "2026-11-01T00:00:00.000Z",
				updated_at: "2026-11-20T00:00:00.000Z",
			}
			: undefined),
	} as unknown as CourseStore;
}

interface Captured {
	status: number;
	body: Record<string, unknown>;
}

async function call(
	paths: RuntimePaths,
	body: unknown,
	options: { courseStore?: CourseStore } = {},
): Promise<Captured> {
	let status = 0;
	let payload: Record<string, unknown> = {};
	const res: Record<string, unknown> = {
		destroyed: false,
		writableEnded: false,
		writeHead: (code: number) => { status = code; return res; },
		end: (value?: string) => {
			res.writableEnded = true;
			payload = value ? JSON.parse(value) as Record<string, unknown> : {};
			return res;
		},
	};
	const req = Readable.from([Buffer.from(JSON.stringify(body))]) as IncomingMessage;
	req.headers = {};
	const handled = await handleLearnerRoutes(
		req,
		res as unknown as ServerResponse,
		"POST",
		"/api/learner/action-context",
		{ paths, courseStore: options.courseStore ?? store() },
	);
	expect(handled).toBe(true);
	return { status, body: payload };
}

async function seed(states: KnowledgeState[], misconceptions: Misconception[] = []): Promise<RuntimePaths> {
	const paths = await makePaths();
	await mutateProfile(paths.learnerDataDir, (profile) => {
		profile.knowledge_states = states;
		profile.misconceptions = misconceptions;
		return true;
	});
	return paths;
}

const INTENT = {
	concept_id: "concept_aaaabbbbcccc",
	action: "practice",
	reason_code: "fragile_evidence",
	course_id: "course_english",
};

describe("POST /api/learner/action-context", () => {
	it("returns the stored course, concept and a fresh recommendation", async () => {
		const paths = await seed([state()]);
		const { status, body } = await call(paths, INTENT);
		expect(status).toBe(200);
		expect(body).toMatchObject({
			status: "ok",
			concept: {
				concept_id: "concept_aaaabbbbcccc",
				name: "significant 与 important 的语境区别",
				name_available: true,
				course_id: "course_english",
			},
			course: { course_id: "course_english", title: "英语同义替换", status: "in_progress" },
			recommendation: {
				action: "practice",
				reason_code: "fragile_evidence",
				suggested_kind: "application",
				course_id: "course_english",
			},
		});
		expect(typeof body.as_of).toBe("string");
		expect(body.profile_version).toBeTypeOf("number");
	});

	it("reports a stale card with the rule that fires now", async () => {
		const paths = await seed([state({ state_label: "stable", successful_transfer_count: 2 })]);
		const { status, body } = await call(paths, INTENT);
		expect(status).toBe(200);
		expect(body).toMatchObject({ status: "stale", code: "recommendation_changed" });
		expect(body.current).toMatchObject({ action: "transfer", reason_code: "stable_transfer" });
	});

	it("refuses a course that does not own the concept", async () => {
		const paths = await seed([state()]);
		const { body } = await call(paths, { ...INTENT, course_id: "course_math" });
		expect(body).toMatchObject({ status: "rejected", code: "concept_course_mismatch" });
	});

	it("refuses a review for a paused course instead of preparing a write", async () => {
		const paths = await seed([state({
			state_label: "review_due",
			review_due_at: "2026-01-01T00:00:00.000Z",
		})]);
		const { body } = await call(
			paths,
			{ concept_id: INTENT.concept_id, action: "review", reason_code: "review_due", course_id: "course_english" },
			{ courseStore: store("paused") },
		);
		expect(body).toMatchObject({
			status: "rejected",
			code: "course_not_active",
			course: { status: "paused" },
		});
	});

	it("returns the concept's active misconceptions for the learn confirmation", async () => {
		const paths = await seed([state({ state_label: "misconception" })], [MISCONCEPTION]);
		const { body } = await call(paths, {
			concept_id: INTENT.concept_id,
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_english",
		});
		expect(body).toMatchObject({ status: "ok" });
		expect(body.misconceptions).toEqual([{
			misconception_id: "misc_1",
			description: "把 significant 当成 important 的同义强调",
			severity: 0.8,
		}]);
	});

	it("rejects a malformed intent before touching the profile", async () => {
		const paths = await seed([state()]);
		const { status, body } = await call(paths, { ...INTENT, mastery: 0.95 });
		expect(status).toBe(400);
		expect(body.error).toBe("invalid_intent");
	});

	it("never writes evidence or a checkpoint", async () => {
		const paths = await seed([state()]);
		const { readdir } = await import("node:fs/promises");
		// The store may lazily create its empty manifest on first read; that is
		// not a learning fact. What must not appear is an evidence ledger entry.
		const before = (await readdir(paths.learnerDataDir)).sort();
		await call(paths, INTENT);
		const after = (await readdir(paths.learnerDataDir)).sort();
		expect(after).toEqual(before);
		expect(after).not.toContain("events.jsonl");
		expect(after.filter((name) => name.startsWith("learning"))).toEqual([]);
	});
});
