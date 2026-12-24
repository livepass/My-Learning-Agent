import { describe, expect, it, vi } from "vitest";
import { describeReadinessFailure, probeOwnedBackend } from "./readiness.js";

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
