import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createMisconceptionId, resolveMisconceptionByDescription } from "./memory/learner/misconception-identity.js";
import type { KnowledgeState, LearnerProfile, Misconception } from "./memory/learner/types.js";

/**
 * E5.2-B0 — real HTTP: identity refusals and course-scoped reads.
 *
 * The profile is seeded on disk between requests, the same way the other
 * course E2E tests do; every assertion goes through the production route.
 */

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let home: string;
let port: number;
let child: ChildProcess;
let courseA: string;
let courseB: string;

const request = (path: string, options?: RequestInit) =>
	fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(45_000) });
const post = (path: string, body?: unknown) =>
	request(path, {
		method: "POST",
		...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
	});
const patch = (path: string, body: unknown) =>
	request(path, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const del = (path: string) => request(path, { method: "DELETE" });

const profileFile = () => join(home, "data", "learner", "profile.json");

async function startServer(): Promise<void> {
	child = spawn(process.execPath, ["--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home, "--config-dir", join(home, "config"), "--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"), "--skills-dir", join(home, "skills"), "--port", String(port)],
	{ cwd: process.cwd(), stdio: "ignore" });
	const deadline = Date.now() + 80_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("server exited before readiness");
		try { if ((await request("/health")).ok) return; } catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (child && child.exitCode === null) {
		const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
		child.kill();
		await exited;
	}
}

function state(overrides: Partial<KnowledgeState>): KnowledgeState {
	return {
		concept_id: "concept_a",
		concept_name: "英语同义替换",
		domain: "english",
		course_id: courseA,
		mastery: 0.4,
		confidence: 0.5,
		stability: 0.2,
		evidence_ids: [],
		diagnosis: "",
		next_actions: [],
		origin: "derived",
		state_label: "misconception",
		...overrides,
	};
}

const SHARED = "混淆两个概念的适用条件";
const CONCEPT_B_ID = createMisconceptionId("concept_b", SHARED);

function misc(overrides: Partial<Misconception>): Misconception {
	return {
		misconception_id: "misc_legacy",
		concept_id: "concept_a",
		description: SHARED,
		status: "active",
		severity: 0.5,
		confidence: 0.5,
		first_seen_at: "2026-11-01T00:00:00.000Z",
		last_seen_at: "2026-11-20T00:00:00.000Z",
		evidence_ids: [],
		repair_strategy: "",
		...overrides,
	};
}

async function seedProfile(): Promise<void> {
	const profile = JSON.parse(await readFile(profileFile(), "utf-8")) as LearnerProfile;
	profile.knowledge_states = [
		state({ concept_id: "concept_a", course_id: courseA }),
		state({ concept_id: "concept_c", concept_name: "英语时态", course_id: courseA }),
		state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: courseB }),
		state({ concept_id: "concept_legacy", concept_name: "未归类知识点", course_id: undefined }),
	];
	profile.misconceptions = [
		misc({ misconception_id: "misc_legacy", concept_id: "concept_a" }),
		misc({ misconception_id: CONCEPT_B_ID, concept_id: "concept_b" }),
		misc({ misconception_id: "misc_c", concept_id: "concept_c", description: "时态误区" }),
		misc({ misconception_id: "misc_dup", concept_id: "concept_a", description: "重复身份甲" }),
		misc({ misconception_id: "misc_dup", concept_id: "concept_b", description: "重复身份乙" }),
		misc({ misconception_id: "misc_unclassified", concept_id: "concept_legacy", description: "未归类误区" }),
	];
	await writeFile(profileFile(), `${JSON.stringify(profile, null, 2)}\n`, "utf-8");
}

async function readProfile(): Promise<LearnerProfile> {
	return JSON.parse(await readFile(profileFile(), "utf-8")) as LearnerProfile;
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-e52b0-"));
	await mkdir(join(home, "config"), { recursive: true });
	await mkdir(join(home, "data", "sessions"), { recursive: true });
	await writeFile(join(home, "config", "config.json"), JSON.stringify({
		providers: { fixture: { baseUrl: "http://127.0.0.1:9", apiKey: "fixture", models: [{ id: "dummy" }] } },
		memory: { l1Enabled: true, l2Enabled: false, l3Enabled: false },
	}));
	const allocator = (await import("node:http")).createServer();
	await new Promise<void>((yes) => allocator.listen(0, "127.0.0.1", yes));
	port = (allocator.address() as { port: number }).port;
	await new Promise<void>((yes) => allocator.close(() => yes()));
	await startServer();

	const a = await post("/api/courses", { title: "英语同义替换" });
	expect(a.status).toBe(201);
	courseA = ((await a.json()) as { course_id: string }).course_id;
	const b = await post("/api/courses", { title: "Python 编程" });
	expect(b.status).toBe(201);
	courseB = ((await b.json()) as { course_id: string }).course_id;
	await seedProfile();
}, 120_000);

afterAll(async () => {
	await stopServer();
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-e52b0-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 30_000);

it("B0-W01: a legal human edit is stored and stamped", async () => {
	const response = await patch("/api/learner/profile/misconceptions/misc_legacy", { status: "repairing", severity: 0.8 });
	expect(response.status).toBe(200);
	const body = await response.json() as Misconception;
	expect(body.status).toBe("repairing");
	expect(body.severity).toBe(0.8);
	expect(body.manual?.status).toBeTruthy();
	expect((await readProfile()).misconceptions.find((item) => item.misconception_id === "misc_legacy")?.status).toBe("repairing");
});

it("B0-W02/C06: a request that names another concept is refused and changes nothing", async () => {
	const before = await readProfile();
	const response = await patch("/api/learner/profile/misconceptions/misc_legacy", {
		concept_id: "concept_b",
		status: "resolved",
	});
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ error: "misconception_concept_mismatch" });
	const after = await readProfile();
	expect(after.misconceptions.find((item) => item.misconception_id === "misc_legacy")).toEqual(
		before.misconceptions.find((item) => item.misconception_id === "misc_legacy"),
	);
});

it("B0-W08: duplicate ids are ambiguous until the concept scope is supplied", async () => {
	const ambiguous = await patch("/api/learner/profile/misconceptions/misc_dup", { severity: 0.7 });
	expect(ambiguous.status).toBe(409);
	expect(await ambiguous.json()).toMatchObject({
		error: "misconception_ambiguous",
		concept_ids: expect.arrayContaining(["concept_a", "concept_b"]),
	});

	const scoped = await patch("/api/learner/profile/misconceptions/misc_dup?concept_id=concept_b", { severity: 0.7 });
	expect(scoped.status).toBe(200);
	const profile = await readProfile();
	expect(profile.misconceptions.find((item) => item.misconception_id === "misc_dup" && item.concept_id === "concept_b")?.severity).toBe(0.7);
	expect(profile.misconceptions.find((item) => item.misconception_id === "misc_dup" && item.concept_id === "concept_a")?.severity).toBe(0.5);
});

it("B0-Closure/G14: the HTTP route has no identity write surface", async () => {
	// The only misconception write endpoint patches human-owned fields. An
	// attempt to smuggle a new id, description or concept through it must be
	// ignored: the closure guard would otherwise be bypassable over HTTP.
	const before = await readProfile();
	const beforeRecord = before.misconceptions.find((item) => item.misconception_id === "misc_legacy")!;
	const response = await patch("/api/learner/profile/misconceptions/misc_legacy", {
		description: "被 HTTP 试图改写的描述",
		misconception_id: createMisconceptionId("concept_a", "另一个身份"),
		concept_id: beforeRecord.concept_id,
		severity: 0.6,
	});
	expect(response.status).toBe(200);
	const body = await response.json() as Misconception;
	expect(body.misconception_id).toBe("misc_legacy");
	expect(body.description).toBe(beforeRecord.description);
	expect(body.concept_id).toBe(beforeRecord.concept_id);
	expect(body.severity).toBe(0.6);

	const after = await readProfile();
	expect(after.misconceptions).toHaveLength(before.misconceptions.length);
	const afterRecord = after.misconceptions.find((item) => item.misconception_id === "misc_legacy")!;
	expect(afterRecord.description).toBe(beforeRecord.description);
	expect(resolveMisconceptionByDescription(after, "concept_a", SHARED).status).toBe("resolved");
});

it("B0-C01/C02/C03: each course reads only its own misconceptions", async () => {
	const a = await request(`/api/courses/${courseA}/learner`);
	expect(a.status).toBe(200);
	const aBody = await a.json() as { misconceptions: Misconception[] };
	expect(aBody.misconceptions.map((item) => item.misconception_id).sort()).toEqual(
		["misc_c", "misc_dup", "misc_legacy"].sort(),
	);
	expect(aBody.misconceptions.every((item) => item.concept_id !== "concept_b")).toBe(true);

	const b = await request(`/api/courses/${courseB}/learner`);
	expect(b.status).toBe(200);
	const bBody = await b.json() as { misconceptions: Misconception[] };
	expect(bBody.misconceptions.map((item) => item.misconception_id).sort()).toEqual(
		["misc_dup", CONCEPT_B_ID].sort(),
	);
	expect(bBody.misconceptions.every((item) => item.concept_id === "concept_b")).toBe(true);
});

it("B0-C05: an unclassified misconception stays out of every course view", async () => {
	for (const courseId of [courseA, courseB]) {
		const response = await request(`/api/courses/${courseId}/learner`);
		const body = await response.json() as { misconceptions: Misconception[] };
		expect(body.misconceptions.some((item) => item.misconception_id === "misc_unclassified")).toBe(false);
	}
	const all = await request("/api/learner/profile");
	const profile = await all.json() as LearnerProfile;
	expect(profile.misconceptions.some((item) => item.misconception_id === "misc_unclassified")).toBe(true);
});

it("B0-C04: deleting course A leaves course B's misconception and evidence references intact", async () => {
	// Give B's record an evidence reference that must survive the other delete.
	const before = await readProfile();
	const bRecord = before.misconceptions.find((item) => item.misconception_id === CONCEPT_B_ID)!;
	bRecord.evidence_ids = ["evt_b_keep"];
	await writeFile(profileFile(), `${JSON.stringify(before, null, 2)}\n`, "utf-8");

	expect((await post(`/api/courses/${courseA}/archive`)).status).toBe(200);
	const deleted = await del(`/api/courses/${courseA}`);
	expect(deleted.status).toBe(200);

	const profile = await readProfile();
	// A derived record of the deleted course is gone …
	expect(profile.misconceptions.some((item) => item.misconception_id === "misc_c")).toBe(false);
	// … while the record a human edited in B0-W01 stays as history, not deleted.
	const humanOwned = profile.misconceptions.find((item) => item.misconception_id === "misc_legacy");
	expect(humanOwned?.concept_id).toBe("concept_a");
	expect(humanOwned?.manual?.status).toBeTruthy();
	const kept = profile.misconceptions.find((item) => item.misconception_id === CONCEPT_B_ID)!;
	expect(kept.concept_id).toBe("concept_b");
	expect(kept.evidence_ids).toEqual(["evt_b_keep"]);

	const b = await request(`/api/courses/${courseB}/learner`);
	const bBody = await b.json() as { misconceptions: Misconception[] };
	expect(bBody.misconceptions.some((item) => item.misconception_id === CONCEPT_B_ID)).toBe(true);
});
