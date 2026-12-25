/** Types for the desktop default-workspace selector (electron/workspace-path.js). */
export const WORKSPACE_DIR_NAME: string;
export const WORKSPACE_TEMP_DIR_NAME: string;
export const WORKSPACE_SOURCES: {
	sandbox: "sandbox";
	custom: "custom";
	documents: "documents";
	fallback: "user_data_fallback";
	unavailable: "unavailable";
};
export const defaultWorkspaceIo: {
	existsSync: (path: string) => boolean;
	lstatSync: (path: string) => { isSymbolicLink(): boolean; isDirectory(): boolean };
	mkdirSync: (path: string, options?: unknown) => unknown;
	openSync: (path: string, flags: string, mode?: number) => number;
	writeFileSync: (fd: number, data: string) => void;
	closeSync: (fd: number) => void;
	unlinkSync: (path: string) => void;
	realpathSync: (path: string) => string;
};
export type WorkspaceSelectionSource = "sandbox" | "custom" | "documents" | "user_data_fallback" | "unavailable";
export interface WorkspaceChoice {
	kind: "documents" | "user_data_fallback";
	path: string;
}
export interface WorkspaceSelectionResult {
	workspaceDir: string | null;
	source: WorkspaceSelectionSource;
	documentsRejectedReason: string | null;
	documentsErrorCode: string | null;
	fallbackAttempted: boolean;
	fallbackSucceeded: boolean;
	reason: string | null;
	stage: string | null;
	errorCode: string | null;
	choice: WorkspaceChoice | null;
}
export interface WorkspaceSelectionOptions {
	sandboxWorkspace?: string | null;
	userDataDir: string;
	documentsDir?: string | null;
	documentsError?: string | null;
	customDir?: string | null;
	previousChoice?: { kind?: string; path?: string } | null;
	forbiddenRoots?: Array<string | undefined | null>;
	homeDir?: string | null;
	io?: typeof defaultWorkspaceIo;
	persist?: ((choice: WorkspaceChoice) => void) | null;
}
export function pathShapeRejection(value: unknown): string | null;
export function selectDesktopWorkspace(options: WorkspaceSelectionOptions): WorkspaceSelectionResult;
