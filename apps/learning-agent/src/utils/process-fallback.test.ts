import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHUTDOWN_EXIT_CODES, createGracefulShutdownHandler } from "./process-fallback.js";

function setup(shuttingDown = false, exitTimeoutMs?: number, extra: Record<string, unknown> = {}) {
	const state = { shuttingDown };
	const clients = [{ close: vi.fn() }, { close: vi.fn() }];
	const server = { close: vi.fn<(callback: (error?: Error) => void) => void>() };
	const wss = { clients, close: vi.fn<(callback: () => void) => void>() };
	const exit = vi.fn<(code: number) => void>();
	const onOutcome = vi.fn<(outcome: string, code: number) => void>();
	const shutdown = createGracefulShutdownHandler({ server, wss, exit, exitTimeoutMs, onOutcome, ...extra }, state);
	return { state, clients, server, wss, exit, onOutcome, shutdown };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
});

describe("graceful shutdown handler", () => {
	it("closes every terminal client with 1001 before closing either server", () => {
		const { state, clients, server, wss, exit, shutdown } = setup();

		shutdown();

		expect(state.shuttingDown).toBe(true);
		for (const ws of clients) {
			expect(ws.close).toHaveBeenCalledExactlyOnceWith(1001, "Server shutting down");
			expect(ws.close.mock.invocationCallOrder[0]).toBeLessThan(server.close.mock.invocationCallOrder[0]);
		}
		expect(server.close).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
		expect(wss.close).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
		expect(server.close.mock.invocationCallOrder[0]).toBeLessThan(wss.close.mock.invocationCallOrder[0]);
		expect(exit).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(1);
	});

	it("a second signal exits immediately with a distinct non-clean code and does not repeat cleanup", () => {
		const { clients, server, wss, exit, onOutcome, shutdown } = setup();

		shutdown();
		shutdown();

		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.duplicateSignal);
		expect(onOutcome).toHaveBeenLastCalledWith("duplicate-signal", SHUTDOWN_EXIT_CODES.duplicateSignal);
		for (const ws of clients) expect(ws.close).toHaveBeenCalledTimes(1);
		expect(server.close).toHaveBeenCalledTimes(1);
		expect(wss.close).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(1);
	});

	it("the internal timeout exits with the timeout code, never success", async () => {
		const { exit, onOutcome, shutdown } = setup();

		shutdown();
		await vi.advanceTimersByTimeAsync(7_999);
		expect(exit).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.timeout);
		expect(onOutcome).toHaveBeenCalledWith("timeout", SHUTDOWN_EXIT_CODES.timeout);
		expect(exit).not.toHaveBeenCalledWith(0);
	});

	it.each(["HTTP", "WebSocket"])("waits for both close callbacks when %s finishes first, then exits clean", async (first) => {
		const { server, wss, exit, onOutcome, shutdown } = setup();

		shutdown();
		const callbacks = [server.close.mock.calls[0][0], wss.close.mock.calls[0][0]];
		if (first === "WebSocket") callbacks.reverse();
		callbacks[0]();
		await vi.advanceTimersByTimeAsync(0);
		expect(exit).not.toHaveBeenCalled();
		callbacks[1]();
		await vi.advanceTimersByTimeAsync(0);
		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.clean);
		expect(onOutcome).toHaveBeenCalledWith("clean", SHUTDOWN_EXIT_CODES.clean);
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(8_000);
		expect(exit).toHaveBeenCalledTimes(1);
	});

	it("uses an injected exit timeout and reports it as a timeout", async () => {
		const { exit, onOutcome, shutdown } = setup(false, 50);

		shutdown();
		await vi.advanceTimersByTimeAsync(49);
		expect(exit).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.timeout);
		expect(onOutcome).toHaveBeenCalledWith("timeout", SHUTDOWN_EXIT_CODES.timeout);
	});

	it("a second signal on an already-claimed state exits non-zero without cleanup", () => {
		const { clients, server, wss, exit, shutdown } = setup(true);

		shutdown();

		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.duplicateSignal);
		for (const ws of clients) expect(ws.close).not.toHaveBeenCalled();
		expect(server.close).not.toHaveBeenCalled();
		expect(wss.close).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("a thrown server close is reported as close-failed, not clean", async () => {
		const { clients, server, wss, exit, onOutcome, shutdown } = setup();
		clients[0].close.mockImplementation(() => { throw new Error("client close failed"); });
		server.close.mockImplementation(() => { throw new Error("server close failed"); });
		wss.close.mockImplementation((callback) => callback());

		shutdown();
		await vi.advanceTimersByTimeAsync(0);

		expect(clients[1].close).toHaveBeenCalledExactlyOnceWith(1001, "Server shutting down");
		expect(wss.close).toHaveBeenCalledTimes(1);
		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.closeFailed);
		expect(onOutcome).toHaveBeenCalledWith("close-failed", SHUTDOWN_EXIT_CODES.closeFailed);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("a close callback that reports an error is close-failed", async () => {
		const { server, wss, exit, onOutcome, shutdown } = setup();
		wss.close.mockImplementation((callback) => callback());

		shutdown();
		server.close.mock.calls[0][0](new Error("close error"));
		await vi.advanceTimersByTimeAsync(0);

		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.closeFailed);
		expect(onOutcome).toHaveBeenCalledWith("close-failed", SHUTDOWN_EXIT_CODES.closeFailed);
	});

	it("a thrown synchronous cleanup is reported as cleanup-failed", async () => {
		const { server, wss, exit, onOutcome, shutdown } = setup(false, undefined, {
			cleanup: () => { throw new Error("cleanup failed"); },
		});
		wss.close.mockImplementation((callback) => callback());

		shutdown();
		server.close.mock.calls[0][0]();
		await vi.advanceTimersByTimeAsync(0);

		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.cleanupFailed);
		expect(onOutcome).toHaveBeenCalledWith("cleanup-failed", SHUTDOWN_EXIT_CODES.cleanupFailed);
	});

	it("waits for tracked async writes and reports clean only after they settle", async () => {
		let release!: () => void;
		const pending = new Promise<void>((resolve) => { release = resolve; });
		const drainPendingWrites = vi.fn(async () => {
			await pending;
			return { ok: true, remaining: 0 };
		});
		const { server, wss, exit, onOutcome, shutdown } = setup(false, undefined, { drainPendingWrites, drainTimeoutMs: 2_000 });
		wss.close.mockImplementation((callback) => callback());

		shutdown();
		server.close.mock.calls[0][0]();
		await vi.advanceTimersByTimeAsync(0);
		// The close callbacks finished, but the tracked write has not settled.
		expect(exit).not.toHaveBeenCalled();
		expect(drainPendingWrites).toHaveBeenCalledExactlyOnceWith(2_000);
		release();
		await vi.advanceTimersByTimeAsync(0);
		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.clean);
		expect(onOutcome).toHaveBeenCalledWith("clean", SHUTDOWN_EXIT_CODES.clean);
	});

	it("pending writes that do not drain in time are drain-failed, not clean", async () => {
		const drainPendingWrites = vi.fn(async () => ({ ok: false, remaining: 2 }));
		const { server, wss, exit, onOutcome, shutdown } = setup(false, undefined, { drainPendingWrites });
		wss.close.mockImplementation((callback) => callback());

		shutdown();
		server.close.mock.calls[0][0]();
		await vi.advanceTimersByTimeAsync(0);

		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.drainFailed);
		expect(onOutcome).toHaveBeenCalledWith("drain-failed", SHUTDOWN_EXIT_CODES.drainFailed);
	});

	it("a write that failed during the drain (remaining 0, failures > 0) is drain-failed, not clean", async () => {
		const drainPendingWrites = vi.fn(async () => ({ ok: false, remaining: 0, failures: 1, timedOut: false }));
		const { server, wss, exit, onOutcome, shutdown } = setup(false, undefined, { drainPendingWrites });
		wss.close.mockImplementation((callback) => callback());

		shutdown();
		server.close.mock.calls[0][0]();
		await vi.advanceTimersByTimeAsync(0);

		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.drainFailed);
		expect(onOutcome).toHaveBeenCalledWith("drain-failed", SHUTDOWN_EXIT_CODES.drainFailed);
		expect(exit).not.toHaveBeenCalledWith(SHUTDOWN_EXIT_CODES.clean);
	});

	it("a throwing drain is drain-failed", async () => {
		const { server, wss, exit, onOutcome, shutdown } = setup(false, undefined, {
			drainPendingWrites: vi.fn(async () => { throw new Error("drain exploded"); }),
		});
		wss.close.mockImplementation((callback) => callback());

		shutdown();
		server.close.mock.calls[0][0]();
		await vi.advanceTimersByTimeAsync(0);

		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.drainFailed);
		expect(onOutcome).toHaveBeenCalledWith("drain-failed", SHUTDOWN_EXIT_CODES.drainFailed);
	});

	it("the timeout wins if a drain never finishes, and it is never success", async () => {
		const drainPendingWrites = vi.fn(() => new Promise<{ ok: boolean; remaining: number }>(() => {}));
		const { server, wss, exit, onOutcome, shutdown } = setup(false, 50, { drainPendingWrites });
		wss.close.mockImplementation((callback) => callback());

		shutdown();
		server.close.mock.calls[0][0]();
		await vi.advanceTimersByTimeAsync(50);

		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.timeout);
		expect(onOutcome).toHaveBeenCalledWith("timeout", SHUTDOWN_EXIT_CODES.timeout);
	});

	it("drops idle connections immediately; cutting lingering ones is reported as connections-force-closed", async () => {
		const state = { shuttingDown: false };
		const exit = vi.fn<(code: number) => void>();
		const onOutcome = vi.fn<(outcome: string, code: number) => void>();
		const server = {
			close: vi.fn<(callback: (error?: Error) => void) => void>(),
			closeIdleConnections: vi.fn(),
			closeAllConnections: vi.fn(),
		};
		const shutdown = createGracefulShutdownHandler({ server, exit, exitTimeoutMs: 8_000, closeAllConnectionsAfterMs: 300, onOutcome }, state);

		shutdown();
		expect(server.closeIdleConnections).toHaveBeenCalledTimes(1);
		expect(server.close).toHaveBeenCalledTimes(1);
		expect(server.closeAllConnections).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(299);
		expect(server.closeAllConnections).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(server.closeAllConnections).toHaveBeenCalledTimes(1);

		// The connection had to be cut, so even after close resolves this is not clean.
		server.close.mock.calls[0][0]();
		await vi.advanceTimersByTimeAsync(0);
		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.connectionsForceClosed);
		expect(onOutcome).toHaveBeenCalledWith("connections-force-closed", SHUTDOWN_EXIT_CODES.connectionsForceClosed);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("closing before the cut deadline is clean and cancels the cut timer", async () => {
		const state = { shuttingDown: false };
		const exit = vi.fn<(code: number) => void>();
		const server = {
			close: vi.fn<(callback: (error?: Error) => void) => void>(),
			closeIdleConnections: vi.fn(),
			closeAllConnections: vi.fn(),
		};
		const shutdown = createGracefulShutdownHandler({ server, exit, exitTimeoutMs: 8_000, closeAllConnectionsAfterMs: 300 }, state);

		shutdown();
		await vi.advanceTimersByTimeAsync(100);
		server.close.mock.calls[0][0]();
		await vi.advanceTimersByTimeAsync(0);
		expect(exit).toHaveBeenCalledExactlyOnceWith(SHUTDOWN_EXIT_CODES.clean);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(server.closeAllConnections).not.toHaveBeenCalled();
		expect(exit).toHaveBeenCalledTimes(1);
	});

	it("does not schedule connection cuts when the server has no closeAllConnections", () => {
		const { shutdown } = setup();
		shutdown();
		// Only the force-exit timer exists for a minimal test double.
		expect(vi.getTimerCount()).toBe(1);
	});
});
