import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, it, vi } from "vitest";
import { DIAGNOSTIC_PLAN_PROPOSAL } from "./learning/diagnostic-fixture.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

/**
 * E5.2-B1-Final — repair-before reproduction (R01–R05).
 *
 * Observation-only: every step prints what the *current* production code does,
 * so the same file can be run before and after the fix and the two raw logs
 * compared. Assertions only cover "the request was served", never the expected
 * contract, because the contract is what this run is measuring.
 */

const execFileAsync = promisify(execFile);

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
const providerBodies: string[] = [];
let holdNextCompletion = false;
let releaseHeld: (() => void) | null = null;
let heldSignal: Promise<void> | null = null;
let signalHeld: (() => void) | null = null;

let courseA: string;
let courseB: string;
let sessionA: string;
let miscM1: string;
let miscM2: string;

const CONCEPT_A = "concept_a";
const CONCEPT_H = "concept_hist";
const CONCEPT_N = "concept_noref";
const D1 = "把浅拷贝当成深拷贝";
const D2 = "认为赋值会复制对象";
const D_HIST = "历史遗留：把引用相等当成值相等";
const D_NOREF = "历史遗留：认为列表下标从 1 开始";

const ANSWER = {
	prompt: "请解释 Python 中变量赋值与对象复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到对象，复制创建新的对象。",
	rubric: [
		{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 2 },
		{ criterion_id: "c2", description: "说明复制创建新对象", weight: 1 },
	],
	hints: ["先想想两个名字指向什么"],
};

const request = (path: string, options?: RequestInit) =>
	fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(90_000) });
const post = (path: string, body?: unknown) =>
	request(path, {
		method: "POST",
		...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
	});


function sseChunk(content: string, finish: string | null): string {
	return JSON.stringify({
		id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy",
		choices: [{ index: 0, delta: content ? { role: "assistant", content } : {}, finish_reason: finish }],
	});
}

function log(label: string, value: unknown): void {
	process.stdout.write(`\n[${label}] ${JSON.stringify(value)}\n`);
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
	const deadline = Date.now() + 90_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("repro server exited before readiness");
		try {
			if ((await request("/health")).ok) return;
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("repro server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

async function seedLearnerStore(): Promise<void> {
	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const identity = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/misconception-identity.ts")).href;
	const repair = pathToFileURL(resolve("apps/learning-agent/src/learning/repair-target.ts")).href;
	const script = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile, loadEvents } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
import { assessMisconceptionProvenance, resolveTrustedMisconceptionTarget } from ${JSON.stringify(identity)};
import { resolveRepairTarget } from ${JSON.stringify(repair)};
const dir = process.env.SEED_DIR;
const courseA = process.env.SEED_COURSE_A;
const courseB = process.env.SEED_COURSE_B;
const state = (conceptId, courseId, label) => ({
	concept_id: conceptId, concept_name: label, domain: "python", course_id: courseId,
	mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [],
	diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
});
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [
		state(${JSON.stringify(CONCEPT_A)}, courseA, "Python 变量赋值与复制"),
		state(${JSON.stringify(CONCEPT_H)}, courseA, "Python 历史知识点"),
		state(${JSON.stringify(CONCEPT_N)}, courseA, "Python 历史知识点二"),
		state("concept_b", courseB, "Python 对象模型"),
	];
	profile.misconceptions = [];
});
const candidate = (conceptId, description) => createLearningEvent(
	"default", "concept_explained",
	{ concept_ids: [conceptId], session_id: "s_" + conceptId },
	{ concept: conceptId },
	{ misconception_candidates: [description] },
);
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_A)}, ${JSON.stringify(D1)}));
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_A)}, ${JSON.stringify(D2)}));
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_H)}, ${JSON.stringify(D_HIST)}));
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_N)}, ${JSON.stringify(D_NOREF)}));
// Simulate records written before B1: no server creation marker. The ledger is
// untouched, so this is exactly the pre-B1 on-disk shape the resolver reads.
await mutateProfile(dir, (profile) => {
	for (const item of profile.misconceptions) {
		if (item.description === ${JSON.stringify(D_HIST)} || item.description === ${JSON.stringify(D_NOREF)}) {
			delete item.origin_event_id;
		}
		if (item.description === ${JSON.stringify(D_NOREF)}) item.evidence_ids = [];
	}
});
const profile = await loadProfile(dir);
const events = await loadEvents(dir);
const id = (description) => profile.misconceptions.find((item) => item.description === description).misconception_id;
const describeCase = (label, description, conceptId) => {
	const target = profile.misconceptions.find((item) => item.description === description);
	const provenance = assessMisconceptionProvenance(profile, events, target);
	const trusted = resolveTrustedMisconceptionTarget(profile, {
		misconception_id: target.misconception_id, concept_id: conceptId, course_id: courseA,
		provenance_policy: "require_trusted", events,
	});
	const repairTarget = resolveRepairTarget({
		profile, events, concept_id: conceptId, course_id: courseA,
		candidate_id: target.misconception_id, source: "learner_selected", now: new Date(),
	});
	return {
		label,
		origin_event_id: target.origin_event_id === undefined ? "undefined" : target.origin_event_id,
		evidence_refs: target.evidence_ids.length,
		provenance: provenance.trust,
		authoritative: provenance.authoritative_proof,
		trusted_status: trusted.status,
		repair: repairTarget.status === "ok" ? "ok" : repairTarget.code,
	};
};
const r01 = [
	describeCase("G0_new", ${JSON.stringify(D1)}, ${JSON.stringify(CONCEPT_A)}),
	describeCase("G1_no_refs", ${JSON.stringify(D_NOREF)}, ${JSON.stringify(CONCEPT_N)}),
	describeCase("G2_historical_first_ref", ${JSON.stringify(D_HIST)}, ${JSON.stringify(CONCEPT_H)}),
];
process.stdout.write(JSON.stringify({
	r01,
	ids: {
		m1: id(${JSON.stringify(D1)}), m2: id(${JSON.stringify(D2)}),
		hist: id(${JSON.stringify(D_HIST)}), noref: id(${JSON.stringify(D_NOREF)}),
	},
}));
`;
	const { stdout } = await execFileAsync(process.execPath, [
		"--import", "tsx", "--input-type=module", "-e", script,
	], {
		cwd: process.cwd(),
		timeout: 120_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE_A: courseA, SEED_COURSE_B: courseB },
	});
	const seeded = JSON.parse(stdout) as {
		r01: unknown[];
		ids: { m1: string; m2: string; hist: string; noref: string };
	};
	miscM1 = seeded.ids.m1;
	miscM2 = seeded.ids.m2;
	log("R01-baseline", seeded.r01);
}

let sessionCounter = 0;

async function startSession(courseId: string, label: string): Promise<string> {
	sessionCounter += 1;
	const plan = await post(`/api/courses/${courseId}/plans`, {
		title: `${label} 计划`,
		status: "active",
		stages: [{ title: "基础", tasks: [{ title: `读一段材料 ${sessionCounter}` }] }],
	});
	if (![200, 201].includes(plan.status)) throw new Error(`plan failed: ${plan.status}`);
	const taskId = ((await plan.json()) as { tasks: Array<{ task_id: string }> }).tasks[0]!.task_id;
	const started = await post(`/api/courses/${courseId}/learning/start`, {
		task_id: taskId,
		request_id: `req_start_${sessionCounter}`,
	});
	if (![200, 201].includes(started.status)) throw new Error(`start failed: ${started.status}`);
	return ((await started.json()) as { session: { session_id: string } }).session.session_id;
}

function recordPath(sessionId: string): string {
	return join(home, "data", "learning", `${sessionId}.json`);
}

async function readRecord(sessionId: string): Promise<Record<string, unknown>> {
	return JSON.parse(await readFile(recordPath(sessionId), "utf-8")) as Record<string, unknown>;
}

async function teach(sessionId: string, conceptId: string, courseId: string, misconceptionId: string | undefined, tag: string): Promise<number> {
	const response = await post("/api/chat/stream", {
		prompt: "请针对这条误区做一次针对性讲解。",
		sessionId,
		clientRequestId: `req_teach_${tag}`,
		learning_action: {
			concept_id: conceptId,
			action: "learn",
			reason_code: "active_misconception",
			course_id: courseId,
			...(misconceptionId ? { misconception_id: misconceptionId } : {}),
		},
	});
	const text = await response.text();
	if (!text.includes('"type":"done"')) {
		log(`teach-${tag}-no-done`, text.slice(-600));
	}
	return response.status;
}

async function teachingOffer(sessionId: string): Promise<{ status: number; body: Record<string, unknown> }> {
	const response = await request(`/api/sessions/${sessionId}/learning/repair-target`);
	return { status: response.status, body: await response.json() as Record<string, unknown> };
}

async function acceptTarget(sessionId: string, teachingOfferId: string, extra?: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
	const response = await post(`/api/sessions/${sessionId}/learning/repair-target`, {
		teaching_offer_id: teachingOfferId,
		...extra,
	});
	return { status: response.status, body: await response.json() as Record<string, unknown> };
}

async function generate(sessionId: string, conceptId: string, conceptLabel: string, requestId: string, revision: number, offerId?: string): Promise<{ status: number; body: Record<string, unknown> }> {
	const response = await post(`/api/sessions/${sessionId}/learning/questions/generate`, {
		concept: conceptLabel,
		concept_id: conceptId,
		request_id: requestId,
		expected_revision: revision,
		allow_model_fallback: true,
		...(offerId ? { intent: "misconception_verification", repair_offer_id: offerId } : {}),
	});
	return { status: response.status, body: await response.json() as Record<string, unknown> };
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-b1f-repro-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			providerBodies.push(body);
			// E5.2-B2-B1: a formal verification generation must return a plan
			// proposal; ordinary generations must not.
			const text = JSON.stringify(body.includes("本次针对性验证")
				? { ...ANSWER, diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL }
				: ANSWER);
			const write = () => {
				res.writeHead(200, { "Content-Type": "text/event-stream" });
				res.write(`data: ${sseChunk(text.slice(0, 120), null)}\n\n`);
				res.write(`data: ${sseChunk(text.slice(120), null)}\n\n`);
				res.write(`data: ${sseChunk("", "stop")}\n\n`);
				res.end("data: [DONE]\n\n");
			};
			if (holdNextCompletion) {
				holdNextCompletion = false;
				releaseHeld = write;
				signalHeld?.();
				return;
			}
			write();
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
	const createdA = await post("/api/courses", { title: "Python 基础" });
	courseA = ((await createdA.json()) as { course_id: string }).course_id;
	const createdB = await post("/api/courses", { title: "Python 进阶" });
	courseB = ((await createdB.json()) as { course_id: string }).course_id;
	sessionA = await startSession(courseA, "变量赋值");

	await stopServer();
	await seedLearnerStore();
	await startServer();
}, 300_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-b1f-repro-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 30_000);

describe("E5.2-B1-Final R01–R05 baseline observations", () => {
	it("R01: historical first reference and the formal entry", async () => {
		await post(`/api/sessions/${sessionA}/learning`, {});
		// No teaching happened in this conversation, so even a well-formed
		// handle must not exist; a hand-made one is refused.
		const hist = await acceptTarget(sessionA, "rto_000000000000000000000000");
		log("R01-http-historical", { status: hist.status, error: hist.body.error });
		const listed = await teachingOffer(sessionA);
		log("R01-http-offer-list", { status: listed.status, offer: listed.body.offer ?? null });
	});

	it("R02: teaching M1 then asking for M2", async () => {
		const session = await startSession(courseA, "M1M2");
		await post(`/api/sessions/${session}/learning`, {});
		const teaching = await teach(session, CONCEPT_A, courseA, miscM1, "r02");
		log("R02-record-after-teach", await readRecord(session));
		const offer = await teachingOffer(session);
		const m1Offer = (offer.body.offer ?? {}) as { offer_id?: string; misconception_id?: string };
		const accepted = await acceptTarget(session, m1Offer.offer_id ?? "");
		log("R02-teaching-offer", {
			teaching_status: teaching,
			offer: m1Offer,
			accepted_status: accepted.status,
		});

		// Same conversation, same handle, but the body claims another target.
		const swapped = await acceptTarget(session, m1Offer.offer_id ?? "", { misconception_id: miscM2 });
		log("R02-body-switch", { status: swapped.status, error: swapped.body.error });

		// A handle from another conversation is not transferable.
		const other = await startSession(courseA, "别的会话");
		await post(`/api/sessions/${other}/learning`, {});
		await teach(other, CONCEPT_A, courseA, miscM2, "r02-other");
		const otherOffer = await teachingOffer(other);
		const foreign = await acceptTarget(session, ((otherOffer.body.offer ?? {}) as { offer_id?: string }).offer_id ?? "");
		log("R02-foreign-offer", { status: foreign.status, error: foreign.body.error });

		const noTeaching = await startSession(courseA, "无教学");
		await post(`/api/sessions/${noTeaching}/learning`, {});
		const cold = await acceptTarget(noTeaching, "rto_000000000000000000000000");
		log("R02-offer-without-teaching", { status: cold.status, error: cold.body.error });
	});

	it("R03: switching the current offer while the model generates", async () => {
		const session = await startSession(courseA, "生成期间切换");
		await post(`/api/sessions/${session}/learning`, {});
		await teach(session, CONCEPT_A, courseA, miscM1, "r03");
		const m1 = await teachingOffer(session);
		const offer1 = ((m1.body.offer ?? {}) as { offer_id?: string }).offer_id!;
		await acceptTarget(session, offer1);

		heldSignal = new Promise<void>((yes) => { signalHeld = yes; });
		holdNextCompletion = true;
		const pending = generate(session, CONCEPT_A, "Python 变量赋值与复制", "req_r03", 1, offer1);
		await heldSignal;
		// A legal switch: a second targeted lesson for M2 completes while the M1
		// question is still being written. Its completion replaces the current
		// invitation, which is what the stale request must notice.
		await teach(session, CONCEPT_A, courseA, miscM2, "r03-m2");
		const m2 = await teachingOffer(session);
		const offer2 = ((m2.body.offer ?? {}) as { offer_id?: string }).offer_id!;
		const accepted2 = await acceptTarget(session, offer2);
		const before = await readRecord(session);
		releaseHeld!();
		const result = await pending;
		const after = await readRecord(session);
		log("R03-offer-switch", {
			initial_offer: offer1,
			current_offer_before_release: offer2,
			changed: offer1 !== offer2,
			m2_status: accepted2.status,
			revision_before: (before.checkpoint as { revision: number }).revision,
			revision_after: (after.checkpoint as { revision: number }).revision,
			response_status: result.status,
			questions: (after.questions as unknown[]).length,
			frozen: (after.questions as Array<Record<string, unknown>>)[0]?.repair_target ?? null,
		});
		heldSignal = null;
		signalHeld = null;
		releaseHeld = null;
	});

	it("R04: course binding changes while the model generates", async () => {
		const session = await startSession(courseA, "生成期间归档");
		await post(`/api/sessions/${session}/learning`, {});
		await teach(session, CONCEPT_A, courseA, miscM1, "r04");
		const m1 = await teachingOffer(session);
		const offer1 = ((m1.body.offer ?? {}) as { offer_id?: string }).offer_id!;
		await acceptTarget(session, offer1);

		heldSignal = new Promise<void>((yes) => { signalHeld = yes; });
		holdNextCompletion = true;
		const pending = generate(session, CONCEPT_A, "Python 变量赋值与复制", "req_r04", 1, offer1);
		await heldSignal;
		const archived = await post(`/api/courses/${courseA}/archive`);
		releaseHeld!();
		const result = await pending;
		const after = await readRecord(session);
		log("R04-course-archive-during-generation", {
			archive_status: archived.status,
			response_status: result.status,
			error: result.body.error ?? null,
			questions: (after.questions as unknown[]).length,
			frozen: (after.questions as Array<Record<string, unknown>>)[0]?.repair_target ?? null,
		});
		await post(`/api/courses/${courseA}/restore`);
		await post(`/api/courses/${courseA}/resume`).catch(() => undefined);
		heldSignal = null;
		signalHeld = null;
		releaseHeld = null;
	});

	it("R05: what the generator actually receives", async () => {
		const ordinarySession = await startSession(courseA, "普通");
		await post(`/api/sessions/${ordinarySession}/learning`, {});
		const beforeOrdinary = providerBodies.length;
		await generate(ordinarySession, CONCEPT_A, "Python 变量赋值与复制", "req_r05_plain", 1);
		const ordinaryBody = providerBodies.slice(beforeOrdinary).join("\n");

		const capture = async (label: string, miscId: string, tag: string) => {
			const session = await startSession(courseA, label);
			await post(`/api/sessions/${session}/learning`, {});
			await teach(session, CONCEPT_A, courseA, miscId, tag);
			const offer = await teachingOffer(session);
			const offerId = ((offer.body.offer ?? {}) as { offer_id?: string }).offer_id;
			await acceptTarget(session, offerId ?? "");
			const before = providerBodies.length;
			await generate(session, CONCEPT_A, "Python 变量赋值与复制", `req_r05_${tag}`, 1, offerId);
			return providerBodies.slice(before).join("\n");
		};
		const m1Body = await capture("验证M1", miscM1, "m1");
		const m2Body = await capture("验证M2", miscM2, "m2");
		const hasGenerationPrompt = (body: string) => body.includes("出题助手");
		log("R05-provider-input", {
			ordinary_is_generation: hasGenerationPrompt(ordinaryBody),
			m1_is_generation: hasGenerationPrompt(m1Body),
			m2_is_generation: hasGenerationPrompt(m2Body),
			ordinary_has_m1: ordinaryBody.includes(D1),
			ordinary_has_m2: ordinaryBody.includes(D2),
			m1_has_m1: m1Body.includes(D1),
			m1_has_m2: m1Body.includes(D2),
			m2_has_m1: m2Body.includes(D1),
			m2_has_m2: m2Body.includes(D2),
			m1_equals_m2: m1Body === m2Body,
			m1_equals_ordinary: m1Body === ordinaryBody,
		});
	});
});
