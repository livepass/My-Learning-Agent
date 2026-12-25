import { request as httpRequest } from "node:http";

/**
 * E5.3-A-R2.1 (P0-01) — the minimal production client for the desktop
 * graceful-shutdown request.
 *
 * Why this module exists: the previous implementation used the global
 * `fetch`. On Windows Node 24.14 (Undici 7.21.0) `fetch` adds browser-shaped
 * metadata such as `Sec-Fetch-Mode: cors` to every request. The backend's
 * shutdown route deliberately rejects `Sec-Fetch-*` and `Origin` headers so a
 * browser page cannot drive desktop shutdown — which meant the desktop shell
 * could reject its own request and fall back to a forced kill. This client
 * uses `node:http` instead and sends only what the route expects:
 *
 *   - only `127.0.0.1` on the confirmed listening port passed by the caller —
 *     no arbitrary URL string is accepted;
 *   - no redirect following (node:http never follows; any non-expected status
 *     including 3xx is a failure);
 *   - no proxy (node:http ignores HTTP_PROXY) and no auth inherited from
 *     environment or URL;
 *   - the private shutdown credential travels in the
 *     `x-inno-shutdown-token` header only — never in the URL, never logged;
 *   - no `Origin`, no `Sec-Fetch-*`, no browser-like `Accept`/`User-Agent`.
 *
 * Protocol:
 *   1. optional `isStillCurrent()` re-check (child reference, pid, port,
 *      credential generation and liveness) before anything is sent;
 *   2. `GET /health` — 200 JSON whose `pid` and `runtime_token` match the
 *      expected child proves the listener is this exact child (an identity
 *      proof only; it is NOT a shutdown credential);
 *   3. `isStillCurrent()` re-check right before the privileged request;
 *   4. `POST /api/desktop/shutdown` with `x-inno-shutdown-token` — expects
 *      exactly 202 with the confirmation `{ ok: true, shuttingDown: true }`.
 *      Anything else (other status, 3xx, malformed body, timeout, connection
 *      failure) is a failure and the caller must NOT record a clean exit.
 */

export const SHUTDOWN_CLIENT_TIMEOUT_MS = 1500;
const MAX_JSON_BYTES = 64 * 1024;

/**
 * @typedef {{ ok: boolean, reason: string, status?: number }} ShutdownClientResult
 */

/**
 * One tiny loopback HTTP JSON exchange against 127.0.0.1:<port>.
 * Always resolves (never rejects); the timer bounds the whole exchange.
 *
 * @param {{
 *   port: number,
 *   phase: "health" | "shutdown",
 *   method: "GET" | "POST",
 *   path: string,
 *   headers: Record<string, string>,
 *   timeoutMs: number
 * }} options
 * @returns {Promise<{ ok: boolean, reason: string, status?: number, json?: any }>}
 */
function loopbackJson({ port, phase, method, path, headers, timeoutMs }) {
  return new Promise((resolveExchange) => {
    let settled = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @param {{ ok: boolean, reason: string, status?: number, json?: any }} result */
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolveExchange(result);
    };
    /** @type {import("node:http").ClientRequest} */
    let request;
    try {
      request = httpRequest({
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: { host: `127.0.0.1:${port}`, ...headers },
        // Fresh non-keep-alive socket per call: no shared agent state. node:http
        // never reads HTTP_PROXY/HTTPS_PROXY and no `auth` is ever supplied.
        agent: false,
      }, (response) => {
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_JSON_BYTES) {
            try { request.destroy(); } catch { /* ignore */ }
            finish({ ok: false, reason: `${phase}_oversized`, status: response.statusCode });
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", () => finish({ ok: false, reason: `${phase}_response_error`, status: response.statusCode }));
        response.on("aborted", () => finish({ ok: false, reason: `${phase}_response_aborted`, status: response.statusCode }));
        response.on("end", () => {
          const status = response.statusCode ?? 0;
          let json = null;
          try {
            json = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
          } catch {
            json = null;
          }
          finish({ ok: true, reason: "ok", status, json });
        });
      });
    } catch {
      finish({ ok: false, reason: `${phase}_unreachable` });
      return;
    }
    timer = setTimeout(() => {
      try { request.destroy(); } catch { /* ignore */ }
      finish({ ok: false, reason: `${phase}_timeout` });
    }, timeoutMs);
    request.on("error", () => finish({ ok: false, reason: `${phase}_unreachable` }));
    request.end();
  });
}

/**
 * Ask the desktop backend child to run its own graceful shutdown.
 *
 * @param {{
 *   port: number,
 *   expectedPid: number,
 *   expectedIdentityToken: string,
 *   shutdownToken: string,
 *   isStillCurrent?: () => boolean,
 *   timeoutMs?: number
 * }} options
 * @returns {Promise<ShutdownClientResult>}
 */
export async function requestDesktopShutdown(options) {
  const {
    port,
    expectedPid,
    expectedIdentityToken,
    shutdownToken,
    isStillCurrent,
    timeoutMs = SHUTDOWN_CLIENT_TIMEOUT_MS,
  } = options ?? {};

  if (!Number.isInteger(port) || port <= 0 || port > 65535) return { ok: false, reason: "invalid_port" };
  if (!Number.isInteger(expectedPid) || expectedPid <= 0) return { ok: false, reason: "invalid_pid" };
  if (typeof expectedIdentityToken !== "string" || expectedIdentityToken.length === 0) return { ok: false, reason: "no_credentials" };
  if (typeof shutdownToken !== "string" || shutdownToken.length === 0) return { ok: false, reason: "no_credentials" };
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return { ok: false, reason: "invalid_timeout" };

  /** @returns {boolean} */
  const stillCurrent = () => {
    if (typeof isStillCurrent !== "function") return true;
    try {
      return isStillCurrent() !== false;
    } catch {
      return false;
    }
  };

  if (!stillCurrent()) return { ok: false, reason: "stale_target" };

  // Step 1: proof of identity only (the path is fixed; no arbitrary URL).
  const health = await loopbackJson({
    port,
    phase: "health",
    method: "GET",
    path: "/health",
    headers: {},
    timeoutMs,
  });
  if (!health.ok) return { ok: false, reason: health.reason };
  if (health.status !== 200) return { ok: false, reason: `health_${health.status}`, status: health.status };
  const payload = health.json;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, reason: "health_malformed", status: 200 };
  }
  if (payload.pid !== expectedPid || payload.runtime_token !== expectedIdentityToken) {
    return { ok: false, reason: "identity_mismatch", status: 200 };
  }

  // Step 2: re-check identity of the target right before sending the private
  // shutdown credential. A changed child / generation / port means the
  // credential is never sent anywhere.
  if (!stillCurrent()) return { ok: false, reason: "stale_target" };

  const response = await loopbackJson({
    port,
    phase: "shutdown",
    method: "POST",
    path: "/api/desktop/shutdown",
    headers: { "x-inno-shutdown-token": shutdownToken, "content-length": "0" },
    timeoutMs,
  });
  if (!response.ok) return { ok: false, reason: response.reason };
  if (response.status !== 202) return { ok: false, reason: `shutdown_${response.status}`, status: response.status };
  const confirmation = response.json;
  if (!confirmation || typeof confirmation !== "object" || confirmation.ok !== true || confirmation.shuttingDown !== true) {
    return { ok: false, reason: "shutdown_unconfirmed", status: 202 };
  }
  return { ok: true, reason: "accepted", status: 202 };
}
