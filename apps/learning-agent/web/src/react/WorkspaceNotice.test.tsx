// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../i18n/index.js";
import { WorkspaceNotice } from "./WorkspaceNotice.js";

/**
 * E5.3-A-R2.2 (D08/D11/D12) — workspace fallback/unavailable notice.
 * Uses the shared notice classes (semantic tokens follow light/dark themes).
 */

const api = vi.hoisted(() => ({ getWorkspaceStatus: vi.fn() }));
vi.mock("../api/workspace.js", async () => {
	const actual = await vi.importActual<typeof import("../api/workspace.js")>("../api/workspace.js");
	return { ...actual, ...api };
});

beforeEach(async () => {
	vi.clearAllMocks();
	await i18n.changeLanguage("zh-CN");
});

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage("zh-CN");
});

describe("WorkspaceNotice", () => {
	it("shows the fallback notice when the app-specific workspace is active", async () => {
		api.getWorkspaceStatus.mockResolvedValue({ available: true, source: "user_data_fallback", fallbackActive: true, reason: null });
		render(<WorkspaceNotice />);
		await waitFor(() => expect(screen.getByRole("status").textContent).toContain("文档目录暂时不可用，已使用应用专属工作区。"));
		expect(screen.getByRole("status").className).toContain("mla-notice");
	});

	it("shows the unavailable notice when the workspace is unavailable", async () => {
		api.getWorkspaceStatus.mockResolvedValue({ available: false, source: "unavailable", fallbackActive: false, reason: "workspace_unavailable" });
		render(<WorkspaceNotice />);
		await waitFor(() => expect(screen.getByRole("status").textContent).toContain("当前工作区暂时不可用，部分文件功能受到限制。"));
		expect(screen.getByRole("status").className).toContain("mla-notice--conflict");
	});

	it("renders nothing for a normal Documents workspace", async () => {
		api.getWorkspaceStatus.mockResolvedValue({ available: true, source: "documents", fallbackActive: false, reason: null });
		const view = render(<WorkspaceNotice />);
		await act(async () => { await Promise.resolve(); });
		expect(view.container.textContent).toBe("");
	});

	it("renders nothing and never blocks the page when the status read fails", async () => {
		api.getWorkspaceStatus.mockRejectedValue(new Error("network down"));
		const view = render(<WorkspaceNotice />);
		await act(async () => { await Promise.resolve(); });
		expect(view.container.textContent).toBe("");
	});

	it("provides English copy too", async () => {
		await i18n.changeLanguage("en");
		api.getWorkspaceStatus.mockResolvedValue({ available: true, source: "user_data_fallback", fallbackActive: true, reason: null });
		render(<WorkspaceNotice />);
		await waitFor(() => expect(screen.getByRole("status").textContent).toContain("app-specific workspace"));
	});
});
