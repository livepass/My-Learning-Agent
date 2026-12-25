/**
 * Process-level last-resort handlers (`uncaughtException` / `unhandledRejection`).
 *
 * Without these, a single stray rejection or an exception thrown from inside a
 * catch block (e.g. the HTTP catch-all calling `json()` after SSE headers were
 * already sent) takes the whole process down with no log entry and no cleanup.
 * Node's own stance is that the process state is untrustworthy after an
 * uncaught exception, so these handlers log at fatal level and then shut down
 * gracefully rather than trying to soldier on.
 */

import { logger } from "../logger.js";

export interface ProcessFallbackOptions {
	/**
	 * Best-effort cleanup before exit (e.g. closing the HTTP server so
	 * in-flight SSE/terminal clients get a close frame instead of a hang).
	 * A thrown error here is ignored — the process exits regardless.
	 */
	onFatal?: () => void | Promise<void>;
	/** Max milliseconds to wait for `onFatal` before forcing exit. */
	exitTimeoutMs?: number;
}

/**
 * E5.3-A-R2 (P0-02) — exit codes reported by the graceful shutdown handler.
 *
 * Only {@link SHUTDOWN_EXIT_CODES.clean} means the shutdown completed normally:
 * the listener closed without error, no connection had to be cut, every managed
 * cleanup step succeeded and all tracked async writes settled. Every other code
 * is a distinct failure and must never be read as a clean exit by the parent.
 */
export const SHUTDOWN_EXIT_CODES = {
	clean: 0,
	/** The overall bound expired before shutdown finished (not success). */
	timeout: 70,
	/** Lingering connections had to be force-closed after the grace period. */
	connectionsForceClosed: 71,
	/** Closing the HTTP server failed or threw. */
	closeFailed: 72,
	/** Tracked async writes did not all settle (or drain threw). */
	drainFailed: 73,
	/** Synchronous cleanup (managed child processes) threw. */
	cleanupFailed: 74,
	/** A second signal arrived while a shutdown was already running. */
	duplicateSignal: 75,
} as const;

export type ShutdownOutcome =
	| "clean"
	| "timeout"
	| "connections-force-closed"
	| "close-failed"
	| "drain-failed"
	| "cleanup-failed"
	| "duplicate-signal";

export interface GracefulShutdownOptions {
	server: {
		close(callback: (error?: Error) => void): unknown;
		/** Node http.Server helpers — optional so unit-test doubles need not provide them. */
		closeIdleConnections?: () => void;
		closeAllConnections?: () => void;
	};
	/** Absent when the process serves no WebSocket upgrade endpoint. */
	wss?: {
		clients: Iterable<{ close(code: number, reason: string): void }>;
		close(callback: () => void): unknown;
	};
	/** Synchronous best-effort cleanup (child processes) before servers close. */
	cleanup?: () => void;
	exit: (code: number) => void;
	exitTimeoutMs?: number;
	/**
	 * How long to wait for in-flight requests to drain before sockets are
	 * forcibly closed. Only scheduled when the server exposes
	 * closeAllConnections (a real Node http.Server).
	 */
	closeAllConnectionsAfterMs?: number;
	/**
	 * Waits for tracked asynchronous writes (course state, learning records,
	 * sessions, memory) to settle. Absent in minimal unit tests; when present a
	 * rejected or timed-out drain makes the exit non-clean.
	 */
	drainPendingWrites?: (timeoutMs: number) => Promise<{ ok: boolean; remaining?: number; failures?: number; timedOut?: boolean }>;
	drainTimeoutMs?: number;
	/** Observes the final outcome for logging/tests; never receives secrets. */
	onOutcome?: (outcome: ShutdownOutcome, exitCode: number) => void;
}

let installed = false;
// Fatal faults and signals must claim the same state so neither can start a
// second cleanup while the other path is already shutting down.
const shutdownState = { shuttingDown: false };

export function createGracefulShutdownHandler(
	options: GracefulShutdownOptions,
	state = shutdownState,
): () => void {
	return () => {
		if (state.shuttingDown) {
			// A repeated signal while shutting down forces an immediate exit; it
			// never counts as a clean shutdown.
			try { options.onOutcome?.("duplicate-signal", SHUTDOWN_EXIT_CODES.duplicateSignal); } catch { /* best effort */ }
			options.exit(SHUTDOWN_EXIT_CODES.duplicateSignal);
			return;
		}
		state.shuttingDown = true;

		let exitCalled = false;
		let cleanupFailed = false;
		let closeFailed = false;
		let connectionsForceClosed = false;
		let closeAllTimer: ReturnType<typeof setTimeout> | undefined;

		const finish = (outcome: ShutdownOutcome, exitCode: number) => {
			if (exitCalled) return;
			exitCalled = true;
			if (forceExit) clearTimeout(forceExit);
			if (closeAllTimer) clearTimeout(closeAllTimer);
			try { options.onOutcome?.(outcome, exitCode); } catch { /* best effort */ }
			options.exit(exitCode);
		};

		// Kill managed child processes (e.g. the UNO sidecar) before the
		// servers close so nothing lingers past the exit deadline.
		try { options.cleanup?.(); } catch { cleanupFailed = true; }

		// SSE can keep server.close() pending forever. This bound is a failure
		// exit, never a success: leaving it means shutdown did not complete.
		// The timer stays referenced on purpose: while a shutdown is deciding its
		// outcome (closing, draining tracked writes) the event loop must not empty
		// and let the process exit naturally with the default code 0. finish()
		// clears it in every path.
		const forceExit = setTimeout(() => {
			finish("timeout", SHUTDOWN_EXIT_CODES.timeout);
		}, options.exitTimeoutMs ?? 8_000);

		// Stop accepting new work: close() stops the listener, and idle
		// keep-alive sockets are dropped immediately so they cannot hold the
		// close callback open.
		try { options.server.closeIdleConnections?.(); } catch { closeFailed = true; }

		// ws 8.x does not close clients in noServer mode: send the going-away
		// frame explicitly before closing the servers, avoiding WS 1006 on exit.
		for (const ws of options.wss?.clients ?? []) {
			try { ws.close(1001, "Server shutting down"); } catch { /* best effort */ }
		}

		const closes: Promise<void>[] = [
			new Promise<void>((resolveClose) => {
				try {
					options.server.close((error?: Error) => {
						if (error) closeFailed = true;
						resolveClose();
					});
				} catch {
					closeFailed = true;
					resolveClose();
				}
			}),
		];
		// Only present when the process still serves WebSocket upgrades.
		if (options.wss) {
			closes.push(new Promise<void>((resolveClose) => {
				try { options.wss!.close(() => resolveClose()); } catch { closeFailed = true; resolveClose(); }
			}));
		}

		// In-flight requests get a short grace period; lingering streams (SSE)
		// are then cut. Reaching this timer means shutdown was forced, so it is
		// recorded and reported as its own (non-clean) outcome.
		if (typeof options.server.closeAllConnections === "function") {
			closeAllTimer = setTimeout(() => {
				connectionsForceClosed = true;
				try { options.server.closeAllConnections?.(); } catch { /* best effort */ }
			}, options.closeAllConnectionsAfterMs ?? 500);
			closeAllTimer.unref();
		}

		void Promise.all(closes).then(async () => {
			// HTTP close does not wait for upgraded sockets; let the WS close
			// handshakes finish too before checking the result.
			if (closeAllTimer) {
				clearTimeout(closeAllTimer);
				closeAllTimer = undefined;
			}
			// Wait for tracked durable writes (course state, learning records,
			// sessions, memory) to settle before reporting success.
			let drainOk = true;
			if (options.drainPendingWrites) {
				try {
					const drained = await options.drainPendingWrites(options.drainTimeoutMs ?? 2_000);
					drainOk = drained.ok;
				} catch {
					drainOk = false;
				}
			}
			if (cleanupFailed) return finish("cleanup-failed", SHUTDOWN_EXIT_CODES.cleanupFailed);
			if (closeFailed) return finish("close-failed", SHUTDOWN_EXIT_CODES.closeFailed);
			if (connectionsForceClosed) return finish("connections-force-closed", SHUTDOWN_EXIT_CODES.connectionsForceClosed);
			if (!drainOk) return finish("drain-failed", SHUTDOWN_EXIT_CODES.drainFailed);
			return finish("clean", SHUTDOWN_EXIT_CODES.clean);
		});
	};
}

export function installProcessFallbacks(options: ProcessFallbackOptions = {}): void {
	if (installed) return;
	installed = true;

	const fatal = (kind: string, err: unknown): void => {
		// A second fault while shutting down (e.g. cleanup throws, or another
		// rejection lands) must not recurse — exit immediately.
		if (shutdownState.shuttingDown) {
			process.exit(1);
		}
		shutdownState.shuttingDown = true;

		logger.fatal({ err }, `[inno] ${kind} — shutting down`);

		const forceExit = setTimeout(() => process.exit(1), options.exitTimeoutMs ?? 3_000);
		forceExit.unref();

		Promise.resolve()
			.then(() => options.onFatal?.())
			.catch(() => {
				// Cleanup is best-effort; never let it block or prevent the exit.
			})
			.finally(() => process.exit(1));
	};

	process.on("uncaughtException", (err) => fatal("uncaughtException", err));
	process.on("unhandledRejection", (reason) => fatal("unhandledRejection", reason));
}
