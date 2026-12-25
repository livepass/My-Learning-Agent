import { apiFetch } from "./client.js";

/**
 * E5.3-A-R2.2 — read-only workspace availability for the UI.
 *
 * The backend reports a category (`documents` / `user_data_fallback` /
 * `sandbox` / `custom` / `unavailable`) and never a filesystem path, so the
 * learner only sees a friendly notice instead of technical details.
 */
export interface WorkspaceStatus {
	available: boolean;
	source: string;
	fallbackActive: boolean;
	reason: string | null;
}

export function getWorkspaceStatus(): Promise<WorkspaceStatus> {
	return apiFetch<WorkspaceStatus>("/api/workspace/status");
}
