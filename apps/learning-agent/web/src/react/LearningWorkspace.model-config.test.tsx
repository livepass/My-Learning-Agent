// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTooltipProvider as render } from "./test-utils.js";
import { LearningWorkspace } from "./LearningWorkspace.js";
import { appStore } from "../stores/app-store.js";
import { chatStore } from "../stores/chat-store.js";
import { settingsStore } from "../stores/settings-store.js";
import { sessionsStore } from "../stores/sessions-store.js";
import { navigate } from "./shell/navigation.js";

const api = vi.hoisted(() => ({
	getSettings: vi.fn(),
	getModelStatus: vi.fn(),
}));

vi.mock("../api/settings.js", () => ({
	getSettings: api.getSettings,
	getModelStatus: api.getModelStatus,
	switchBackendModel: vi.fn(),
	upsertProvider: vi.fn(),
	deleteProviderApi: vi.fn(),
	deleteModelApi: vi.fn(),
	saveCloseBehavior: vi.fn(),
	saveMarkdownSettings: vi.fn(),
	saveThemeSettings: vi.fn(async () => ({})),
}));

const MODEL = {
	id: "dummy",
	name: "Dummy",
	provider: "fixture",
	reasoning: false,
	input: ["text"] as Array<"text" | "image">,
	contextWindow: 32768,
	maxTokens: 4096,
};

const unconfiguredSettings = {
	defaultProvider: "local",
	defaultModel: "not-configured",
	configuredModels: [],
	availableModels: [],
	providers: {},
};

const configuredSettings = {
	defaultProvider: "fixture",
	defaultModel: "dummy",
	configuredModels: [MODEL],
	availableModels: [MODEL],
	providers: {},
};

const NOT_CONFIGURED = "尚未配置 AI 模型，请先完成模型设置后再开始学习。";

beforeEach(() => {
	vi.clearAllMocks();
	appStore.chatDraft = "";
	appStore.activePage = "learn";
	chatStore.messages = [];
	chatStore.streamingError = "";
	chatStore.isSending = false;
	chatStore.lastTerminalCode = null;
	chatStore.lastSendOutcome = null;
	sessionsStore.currentSessionId = "fixture.jsonl";
	settingsStore.settings = { ...unconfiguredSettings } as never;
	settingsStore.isLoading = false;
	settingsStore.error = null;
	api.getModelStatus.mockResolvedValue({
		configured: false,
		code: "model_not_configured",
		message: NOT_CONFIGURED,
		defaultProvider: "local",
		defaultModel: "not-configured",
	});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	appStore.chatDraft = "";
	sessionsStore.currentSessionId = null;
	settingsStore.settings = null;
	chatStore.messages = [];
	chatStore.streamingError = "";
	navigate("today", { history: "replace" });
});

describe("E5.3-A-R2.4 P2: learning composer model configuration gate", () => {
	it("B01/B07: unconfigured send shows the settings prompt within 1s, keeps the question and creates no fake reply", async () => {
		const send = vi.spyOn(chatStore, "send");
		render(<LearningWorkspace />);
		const textbox = screen.getByRole("textbox", { name: "学习问题" });
		fireEvent.change(textbox, { target: { value: "请解释 Python 变量" } });

		const startedAt = Date.now();
		fireEvent.click(screen.getByRole("button", { name: "发送" }));
		await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(NOT_CONFIGURED));
		expect(Date.now() - startedAt).toBeLessThan(1000);

		expect((textbox as HTMLTextAreaElement).value).toBe("请解释 Python 变量");
		expect(appStore.chatDraft).toBe("请解释 Python 变量");
		expect(send).not.toHaveBeenCalled();
		expect(chatStore.messages).toEqual([]);
		expect(api.getModelStatus).toHaveBeenCalledTimes(1);

		const action = screen.getByRole("button", { name: "前往模型设置" });
		fireEvent.click(action);
		await waitFor(() => expect(appStore.activePage).toBe("settings"));
	});

	it("B07: a backend model_not_configured refusal restores the draft and shows the same actionable notice", async () => {
		settingsStore.settings = { ...configuredSettings } as never;
		const send = vi.spyOn(chatStore, "send").mockImplementation(async () => {
			chatStore.streamingError = NOT_CONFIGURED;
			return {
				attempted: true,
				outcome: "error",
				terminalCode: "model_not_configured",
				sessionId: "fixture.jsonl",
				clientRequestId: "req",
				ownerGeneration: 1,
			};
		});
		render(<LearningWorkspace />);
		const textbox = screen.getByRole("textbox", { name: "学习问题" });
		fireEvent.change(textbox, { target: { value: "继续讲变量赋值" } });
		fireEvent.click(screen.getByRole("button", { name: "发送" }));

		await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(NOT_CONFIGURED));
		expect(send).toHaveBeenCalledWith("继续讲变量赋值", undefined, "fixture.jsonl", undefined, undefined, undefined, undefined);
		expect(appStore.chatDraft).toBe("继续讲变量赋值");
		expect((textbox as HTMLTextAreaElement).value).toBe("继续讲变量赋值");
		expect(chatStore.messages).toEqual([]);
	});

	it("B03: configuring a model clears the notice and allows the next send without a restart", async () => {
		api.getSettings.mockResolvedValue(configuredSettings);
		const send = vi.spyOn(chatStore, "send").mockResolvedValue({
			attempted: true,
			outcome: "completed",
			terminalCode: null,
			sessionId: "fixture.jsonl",
			clientRequestId: "req",
			ownerGeneration: 1,
		});
		render(<LearningWorkspace />);
		const textbox = screen.getByRole("textbox", { name: "学习问题" });
		fireEvent.change(textbox, { target: { value: "配置后再问" } });
		fireEvent.click(screen.getByRole("button", { name: "发送" }));
		await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(NOT_CONFIGURED));

		// The learner completes model settings in the same session.
		await settingsStore.load();
		await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
		expect(settingsStore.settings?.configuredModels).toHaveLength(1);

		fireEvent.click(screen.getByRole("button", { name: "发送" }));
		await waitFor(() => expect(send).toHaveBeenCalledWith("配置后再问", undefined, "fixture.jsonl", undefined, undefined, undefined, undefined));
	});
});
