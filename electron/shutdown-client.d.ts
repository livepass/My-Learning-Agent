/** Types for the production desktop shutdown client (electron/shutdown-client.js). */
export const SHUTDOWN_CLIENT_TIMEOUT_MS: number;
export interface DesktopShutdownClientOptions {
	port: number;
	expectedPid: number;
	expectedIdentityToken: string;
	shutdownToken: string;
	isStillCurrent?: () => boolean;
	timeoutMs?: number;
}
export interface DesktopShutdownClientResult {
	ok: boolean;
	reason: string;
	status?: number;
}
export function requestDesktopShutdown(options: DesktopShutdownClientOptions): Promise<DesktopShutdownClientResult>;
