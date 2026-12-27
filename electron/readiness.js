/**
 * E5.3-A (P2) - is the backend *this window belongs to* actually ready?
 *
 * The previous probe treated /health 200 as "a listener exists" and any
 * /api/settings answer other than 503 as "ready". Three things that misses:
 *
 * 1. Ownership. Another program holding the port can answer both endpoints.
 *    Readiness therefore requires the health payload to carry the per-launch
 *    token *and* the pid of the child this shell spawned.
 * 2. Bootstrap. /api/settings comes from the in-memory config and can answer
 *    200 while the learner store is still opening. A real local read (the
 *    course list) is what proves storage works.
 * 3. Partial answers. 400/403/404/500 or malformed JSON must never be read as
 *    ready: an old build or a half-dead child would otherwise open the window
 *    onto a service that cannot serve the app.
 *
 * Pure: the fetcher is injected so every branch is unit testable, and main.js
 * only supplies IO.
 */

export const READINESS_TIMEOUTS = {
	health: 3000,
	settings: 8000,
	business: 8000,
};

/** Upper bound for stopping the child before the shell gives up and exits. */
export const SHUTDOWN_TIMEOUT_MS = 8000;

async function readJson(response) {
	try {
		return { ok: true, value: await response.json() };
	} catch {
		return { ok: false };
	}
}

/**
 * Classify readiness.
 *
 * "starting" means come back later (unreachable, bootstrapping, 503).
 * "foreign" means this is not our child - retrying never fixes it.
 * "failed" means our child answered, but wrongly - retrying is pointless.
 */
export async function probeOwnedBackend(options) {
	const { port, expectedToken, expectedPid, isChildAlive, fetchImpl = fetch, onStage } = options;

	if (typeof isChildAlive === "function" && !isChildAlive()) {
		return { state: "failed", reason: "child_exited" };
	}
	if (!Number.isInteger(port) || port <= 0) {
		return { state: "failed", reason: "invalid_port" };
	}

	const base = `http://127.0.0.1:${port}`;

	let health;
	try {
		health = await fetchImpl(`${base}/health`, {
			signal: AbortSignal.timeout(READINESS_TIMEOUTS.health),
			redirect: "error",
		});
	} catch {
		return { state: "starting", reason: "health_unreachable" };
	}
	if (health.status === 503) return { state: "starting", reason: "health_503" };
	if (health.status !== 200) return { state: "starting", reason: `health_${health.status}` };

	const healthRead = await readJson(health);
	if (!healthRead.ok || !healthRead.value || typeof healthRead.value !== "object") {
		return { state: "foreign", reason: "health_malformed" };
	}
	const payload = healthRead.value;
	if (payload.status !== "ok") return { state: "foreign", reason: "health_not_ok" };
	if (!expectedToken || payload.runtime_token !== expectedToken) {
		return { state: "foreign", reason: "token_mismatch" };
	}
	if (!Number.isInteger(expectedPid) || payload.pid !== expectedPid) {
		return { state: "foreign", reason: "pid_mismatch" };
	}
	if (typeof onStage === "function") onStage("health");

	let settings;
	try {
		settings = await fetchImpl(`${base}/api/settings`, {
			signal: AbortSignal.timeout(READINESS_TIMEOUTS.settings),
			redirect: "error",
		});
	} catch {
		return { state: "starting", reason: "settings_unreachable" };
	}
	if (settings.status === 503) return { state: "starting", reason: "bootstrapping" };
	if (settings.status !== 200) return { state: "failed", reason: `settings_${settings.status}` };

	const settingsRead = await readJson(settings);
	if (!settingsRead.ok) return { state: "failed", reason: "settings_malformed" };
	const view = settingsRead.value;
	if (
		!view
		|| typeof view !== "object"
		|| typeof view.defaultProvider !== "string"
		|| typeof view.defaultModel !== "string"
		|| !view.providers
		|| typeof view.providers !== "object"
	) {
		return { state: "failed", reason: "settings_shape" };
	}
	if (typeof onStage === "function") onStage("settings");

	// The course list is the smallest real read of the local store: it needs the
	// course state file on disk, not just the in-memory config.
	let courses;
	try {
		courses = await fetchImpl(`${base}/api/courses`, {
			signal: AbortSignal.timeout(READINESS_TIMEOUTS.business),
			redirect: "error",
		});
	} catch {
		return { state: "starting", reason: "business_unreachable" };
	}
	if (courses.status === 503) return { state: "starting", reason: "bootstrapping" };
	if (courses.status !== 200) return { state: "failed", reason: `business_${courses.status}` };

	const coursesRead = await readJson(courses);
	if (!coursesRead.ok) return { state: "failed", reason: "business_malformed" };
	if (!Array.isArray(coursesRead.value?.courses)) {
		return { state: "failed", reason: "business_shape" };
	}
	if (typeof onStage === "function") onStage("courses");

	return { state: "ready", reason: "ready", backendPid: payload.pid };
}

/** One learner-facing sentence per non-ready reason. Never includes content. */
export function describeReadinessFailure(reason) {
	if (reason === "child_exited") return "本地服务进程已退出。";
	if (reason === "token_mismatch" || reason === "pid_mismatch") {
		return "端口上响应的不是本次启动的本地服务，已停止打开窗口。请关闭占用该端口的程序后重试。";
	}
	if (reason === "health_malformed" || reason === "health_not_ok") {
		return "端口上的服务返回了无法识别的健康检查结果。";
	}
	if (reason === "settings_malformed" || reason === "settings_shape") {
		return "本地设置接口返回了无法识别的数据。";
	}
	if (reason === "business_malformed" || reason === "business_shape") {
		return "本地学习数据接口返回了无法识别的数据。";
	}
	if (reason.startsWith("settings_")) return `本地设置接口返回了 ${reason.slice("settings_".length)}。`;
	if (reason.startsWith("business_")) return `本地学习数据接口返回了 ${reason.slice("business_".length)}。`;
	if (reason.startsWith("health_")) return `本地健康检查返回了 ${reason.slice("health_".length)}。`;
	return "本地服务未能就绪。";
}

/**
 * E5.3-A-R2 (P0-02) — exit codes of the backend's graceful shutdown handler.
 * Must stay in sync with SHUTDOWN_EXIT_CODES in
 * apps/learning-agent/src/utils/process-fallback.ts (asserted by tests).
 */
export const BACKEND_SHUTDOWN_EXIT_CODES = {
	clean: 0,
	timeout: 70,
	connectionsForceClosed: 71,
	closeFailed: 72,
	drainFailed: 73,
	cleanupFailed: 74,
	duplicateSignal: 75,
};

/**
 * Classify what the child's exit really means.
 *
 * "clean" requires ALL of: the graceful request was accepted, the child exited
 * with code 0, no signal, and the port is free again. A non-zero exit code means
 * the backend itself reported an incomplete shutdown (its own timeout, forced
 * connection close, close/cleanup/drain failure) — never clean, even if the
 * port happens to be released. `null`/unknown exit codes and signals are
 * abnormal.
 *
 * @param {{ exitCode?: number | null, signalCode?: string | null, portReleased?: boolean }} [input]
 * @returns {{ outcome: string, clean: boolean, reason: string }}
 */
export function classifyBackendShutdown({ exitCode = null, signalCode = null, portReleased = false } = {}) {
	if (signalCode) {
		return { outcome: "exited-abnormal", clean: false, reason: `signal_${signalCode}` };
	}
	if (exitCode === BACKEND_SHUTDOWN_EXIT_CODES.clean) {
		return portReleased
			? { outcome: "clean", clean: true, reason: "graceful" }
			: { outcome: "port-still-listening", clean: false, reason: "port_in_use" };
	}
	if (exitCode === BACKEND_SHUTDOWN_EXIT_CODES.timeout) return { outcome: "shutdown-timeout", clean: false, reason: "exit_70_timeout" };
	if (exitCode === BACKEND_SHUTDOWN_EXIT_CODES.connectionsForceClosed) return { outcome: "connections-force-closed", clean: false, reason: "exit_71_connections_forced" };
	if (exitCode === BACKEND_SHUTDOWN_EXIT_CODES.closeFailed) return { outcome: "close-failed", clean: false, reason: "exit_72_close_failed" };
	if (exitCode === BACKEND_SHUTDOWN_EXIT_CODES.drainFailed) return { outcome: "drain-failed", clean: false, reason: "exit_73_drain_failed" };
	if (exitCode === BACKEND_SHUTDOWN_EXIT_CODES.cleanupFailed) return { outcome: "cleanup-failed", clean: false, reason: "exit_74_cleanup_failed" };
	if (exitCode === BACKEND_SHUTDOWN_EXIT_CODES.duplicateSignal) return { outcome: "duplicate-signal", clean: false, reason: "exit_75_duplicate_signal" };
	return { outcome: "exited-abnormal", clean: false, reason: `exit_${exitCode === null || exitCode === undefined ? "unknown" : exitCode}` };
}
