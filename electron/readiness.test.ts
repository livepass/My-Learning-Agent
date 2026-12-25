import { describe, expect, it, vi } from "vitest";
import { BACKEND_SHUTDOWN_EXIT_CODES, classifyBackendShutdown, describeReadinessFailure, probeOwnedBackend } from "./readiness.js";
import { SHUTDOWN_EXIT_CODES } from "../apps/learning-agent/src/utils/process-fallback.js";

/**
 * E5.3-A (P2) — readiness is *ownership* plus *business availability*, not just
 * "something answered on the port".
 *
 * Each case below is a way the old probe could open the window onto a service
 * that could not serve the app, or onto a different process entirely.
 */

const TOKEN = "token-abc";
const PID = 4242;

function reply(status: number, body: unknown) {
	return { status, json: async () => body } as unknown as Response;
}

function malformed(status = 200) {
	return { status, json: async () => { throw new Error("not json"); } } as unknown as Response;
}

/** Route a fetch by pathname so each test states only what it cares about. */
function fetchRouting(routes: Record<string, () => Response>) {
	return vi.fn(async (url: string | URL) => {
		const path = new URL(String(url)).pathname;
		const handler = routes[path];
		if (!handler) return reply(404, {});
		return handler();
	});
}

const healthy = () => reply(200, { status: "ok", pid: PID, runtime_token: TOKEN });
const settingsOk = () => reply(200, { defaultProvider: "local", defaultModel: "m", providers: {} });
const coursesOk = () => reply(200, { courses: [] });

function probe(overrides: Record<string, unknown> = {}) {
	return probeOwnedBackend({
		port: 3111,
		expectedToken: TOKEN,
		expectedPid: PID,
		isChildAlive: () => true,
		fetchImpl: fetchRouting({ "/health": healthy, "/api/settings": settingsOk, "/api/courses": coursesOk }),
		...overrides,
	} as Parameters<typeof probeOwnedBackend>[0]);
}

describe("probeOwnedBackend", () => {
	it("is ready only when health, settings and a real store read all succeed", async () => {
		const result = await probe();
		expect(result).toEqual({ state: "ready", reason: "ready", backendPid: PID });
	});

	it("reports staged readiness for startup timing without changing the verdict", async () => {
		const stages: string[] = [];
		const result = await probe({ onStage: (stage: string) => stages.push(stage) });
		expect(result).toMatchObject({ state: "ready", reason: "ready" });
		expect(stages).toEqual(["health", "settings", "courses"]);
	});

	it("never calls the backend ready while its child is dead", async () => {
		const fetchImpl = fetchRouting({});
		const result = await probe({ isChildAlive: () => false, fetchImpl });
		expect(result).toMatchObject({ state: "failed", reason: "child_exited" });
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("treats an unreachable port as still starting", async () => {
		const result = await probe({
			fetchImpl: vi.fn(async () => { throw new Error("ECONNREFUSED"); }),
		});
		expect(result).toMatchObject({ state: "starting", reason: "health_unreachable" });
	});

	it("treats health 503 as bootstrapping, not failure", async () => {
		const result = await probe({
			fetchImpl: fetchRouting({ "/health": () => reply(503, {}) }),
		});
		expect(result).toMatchObject({ state: "starting", reason: "health_503" });
	});

	it("rejects a listener that answers without this launch's token", async () => {
		const result = await probe({
			fetchImpl: fetchRouting({ "/health": () => reply(200, { status: "ok", pid: PID, runtime_token: "other" }) }),
		});
		expect(result).toMatchObject({ state: "foreign", reason: "token_mismatch" });
	});

	it("rejects a listener whose token matches but whose pid is not our child", async () => {
		const result = await probe({
			fetchImpl: fetchRouting({ "/health": () => reply(200, { status: "ok", pid: 9999, runtime_token: TOKEN }) }),
		});
		expect(result).toMatchObject({ state: "foreign", reason: "pid_mismatch" });
	});

	it("rejects a malformed health body instead of reading it as ready", async () => {
		const result = await probe({ fetchImpl: fetchRouting({ "/health": () => malformed() }) });
		expect(result).toMatchObject({ state: "foreign", reason: "health_malformed" });
	});

	it("treats settings 500 as a hard failure, never as ready", async () => {
		const result = await probe({
			fetchImpl: fetchRouting({
				"/health": healthy,
				"/api/settings": () => reply(500, { error: "boom" }),
			}),
		});
		expect(result).toMatchObject({ state: "failed", reason: "settings_500" });
	});

	it("rejects settings that answer 200 with an unusable shape", async () => {
		const result = await probe({
			fetchImpl: fetchRouting({ "/health": healthy, "/api/settings": () => reply(200, { hello: true }) }),
		});
		expect(result).toMatchObject({ state: "failed", reason: "settings_shape" });
	});

	it("keeps retrying while settings says 503 (bootstrap still opening the store)", async () => {
		const result = await probe({
			fetchImpl: fetchRouting({ "/health": healthy, "/api/settings": () => reply(503, {}) }),
		});
		expect(result).toMatchObject({ state: "starting", reason: "bootstrapping" });
	});

	it("rejects a course list that answers 200 with the wrong shape", async () => {
		const result = await probe({
			fetchImpl: fetchRouting({
				"/health": healthy,
				"/api/settings": settingsOk,
				"/api/courses": () => reply(200, { items: [] }),
			}),
		});
		expect(result).toMatchObject({ state: "failed", reason: "business_shape" });
	});

	it("rejects a malformed course body", async () => {
		const result = await probe({
			fetchImpl: fetchRouting({
				"/health": healthy,
				"/api/settings": settingsOk,
				"/api/courses": () => malformed(),
			}),
		});
		expect(result).toMatchObject({ state: "failed", reason: "business_malformed" });
	});

	it("describes each failure in Chinese without leaking content", () => {
		for (const reason of [
			"child_exited", "token_mismatch", "pid_mismatch", "health_malformed",
			"health_not_ok", "settings_malformed", "settings_shape",
			"business_malformed", "business_shape", "settings_500", "business_503", "health_502",
		]) {
			const text = describeReadinessFailure(reason);
			expect(text.length).toBeGreaterThan(0);
			expect(text).not.toContain("token");
		}
		expect(describeReadinessFailure("pid_mismatch")).toContain("端口");
	});
});

describe("classifyBackendShutdown (P0-02)", () => {
	it("stays in sync with the backend's SHUTDOWN_EXIT_CODES", () => {
		expect(BACKEND_SHUTDOWN_EXIT_CODES).toEqual(SHUTDOWN_EXIT_CODES);
	});

	it("is clean only for exit code 0 with no signal and the port released", () => {
		expect(classifyBackendShutdown({ exitCode: 0, signalCode: null, portReleased: true }))
			.toEqual({ outcome: "clean", clean: true, reason: "graceful" });
		expect(classifyBackendShutdown({ exitCode: 0, signalCode: null, portReleased: false }))
			.toMatchObject({ outcome: "port-still-listening", clean: false });
		expect(classifyBackendShutdown({ exitCode: 0, signalCode: "SIGKILL", portReleased: true }))
			.toMatchObject({ outcome: "exited-abnormal", clean: false });
	});

	it("maps every non-zero backend code to a distinct non-clean outcome even if the port is released", () => {
		const expected: Array<[number, string]> = [
			[SHUTDOWN_EXIT_CODES.timeout, "shutdown-timeout"],
			[SHUTDOWN_EXIT_CODES.connectionsForceClosed, "connections-force-closed"],
			[SHUTDOWN_EXIT_CODES.closeFailed, "close-failed"],
			[SHUTDOWN_EXIT_CODES.drainFailed, "drain-failed"],
			[SHUTDOWN_EXIT_CODES.cleanupFailed, "cleanup-failed"],
			[SHUTDOWN_EXIT_CODES.duplicateSignal, "duplicate-signal"],
		];
		for (const [code, outcome] of expected) {
			expect(classifyBackendShutdown({ exitCode: code, signalCode: null, portReleased: true }))
				.toMatchObject({ outcome, clean: false });
		}
		expect(classifyBackendShutdown({ exitCode: 1, signalCode: null, portReleased: true }))
			.toMatchObject({ outcome: "exited-abnormal", clean: false });
		expect(classifyBackendShutdown({ exitCode: null, signalCode: null, portReleased: true }))
			.toMatchObject({ outcome: "exited-abnormal", clean: false });
	});
});
