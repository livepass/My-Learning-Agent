import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	streamChat: vi.fn(),
	abortChat: vi.fn(),
	getChatStatus: vi.fn(),
	streamSessionEvents: vi.fn(),
	submitChatQuestion: vi.fn(),
	getSession: vi.fn(),
	refresh: vi.fn(),
	refreshUntilTopic: vi.fn(),
}));

vi.mock("../api/chat.js", () => ({
	streamChat: mocks.streamChat,
	abortChat: mocks.abortChat,
	getChatStatus: mocks.getChatStatus,
	streamSessionEvents: mocks.streamSessionEvents,
	submitChatQuestion: mocks.submitChatQuestion,
}));

vi.mock("../api/sessions.js", () => ({ getSession: mocks.getSession }));
vi.mock("./sessions-store.js", () => ({ sessionsStore: { currentSessionId: "session.jsonl", refresh: mocks.refresh, refreshUntilTopic: mocks.refreshUntilTopic } }));

import { ChatStoreImpl } from "./chat-store.js";
import { ApiError } from "../api/client.js";
import type { ChatStreamEvent, QuestionnaireResult, StreamEventEnvelope } from "../types/chat.js";
import { answeredQuestionnaireFromTool } from "../utils/questionnaire.js";

const CLIENT_REQUEST_ID = "00000000-0000-4000-8000-000000000001";

function envelope(eventId: number, event: ChatStreamEvent): StreamEventEnvelope {
	return {
		eventId,
		sessionId: "session.jsonl",
		turnId: "turn-1",
		clientRequestId: CLIENT_REQUEST_ID,
		event,
	};
}

function activeSnapshot() {
	return {
		found: true,
		stream: {
			sessionId: "session.jsonl",
			turnId: "turn-1",
			clientRequestId: CLIENT_REQUEST_ID,
			workspaceId: "workspace-1",
			status: "running" as const,
			createdAt: new Date().toISOString(),
			inputSnapshot: { prompt: "hello", submittedAt: new Date().toISOString(), images: [] },
			activeTools: [],
			lastEventId: 3,
			cancelRequested: false,
			baselineMessageCount: 0,
			baselineSessionRevision: "0:0",
			persisted: false,
		},
	};
}

describe("ChatStore stream ownership", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(CLIENT_REQUEST_ID);
		mocks.abortChat.mockResolvedValue(undefined);
		mocks.submitChatQuestion.mockResolvedValue({ accepted: true });
		mocks.getChatStatus.mockResolvedValue(activeSnapshot());
		mocks.getSession.mockResolvedValue({ messages: [], messageCount: 0, sessionRevision: "0:0" });
	});

	it("keeps the owner while a scoped cancellation waits for its terminal event", async () => {
		let releaseTerminal!: () => void;
		const terminalReady = new Promise<void>((resolve) => { releaseTerminal = resolve; });
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "queued" });
			await terminalReady;
			yield envelope(2, { type: "aborted", message: "Stopped", persisted: false });
		});

		const store = new ChatStoreImpl();
		const sending = store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");
		await vi.waitFor(() => expect(store.isSending).toBe(true));
		store.cancel();
		await vi.waitFor(() => expect(mocks.abortChat).toHaveBeenCalledWith("session.jsonl", "turn-1"));
		expect(store.isSending).toBe(true);
		releaseTerminal();
		await sending;
		expect(store.isSending).toBe(false);
		expect(store.messages.at(-1)).toMatchObject({ role: "assistant", transient: true, complete: false });
	});

	it("uses the last cursor for transient reconnect without clearing accumulated text", async () => {
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "queued" });
			yield envelope(2, { type: "stream_state", status: "running" });
			yield envelope(3, { type: "text_delta", delta: "A" });
			throw new Error("network lost");
		});
		mocks.streamSessionEvents.mockImplementation(async function* () {
			yield envelope(4, { type: "text_delta", delta: "B" });
			yield envelope(5, { type: "aborted", message: "Stopped", persisted: false });
		});

		const store = new ChatStoreImpl();
		await store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");
		expect(mocks.streamSessionEvents).toHaveBeenCalledWith("session.jsonl", "turn-1", 3, expect.any(AbortSignal));
		expect(store.messages.at(-1)).toMatchObject({ role: "assistant", content: "AB", transient: true });
	});

	// Mobile browsers kill in-flight streams while the page is suspended; the
	// short reconnect backoff is usually exhausted before the network stack
	// wakes. handleAppResume re-arms recovery without a manual tap.
	it("re-arms an exhausted recovery when the page resumes", async () => {
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "running" });
			throw new Error("network lost");
		});
		let attempts = 0;
		mocks.streamSessionEvents.mockImplementation(async function* () {
			attempts += 1;
			if (attempts < 5) throw new Error("still offline");
			yield envelope(2, { type: "text_delta", delta: "B" });
			yield envelope(3, { type: "aborted", message: "Stopped", persisted: false });
		});

		const store = new ChatStoreImpl();
		await store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");
		expect(attempts).toBe(4); // the automatic backoff budget is exhausted
		expect(store.canReconnect).toBe(true);

		await store.handleAppResume();
		expect(attempts).toBe(5);
		expect(store.canReconnect).toBe(false);
		expect(store.messages.at(-1)).toMatchObject({ role: "assistant", content: "B", transient: true });
	});

	// A suspended page can leave the original fetch hanging forever without an
	// error. A stream with no events for long enough is proactively restarted.
	it("proactively restarts a stream that went stale while suspended", async () => {
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "running" });
			yield envelope(2, { type: "text_delta", delta: "A" });
			await new Promise(() => {}); // suspended tab: never resolves, never errors
		});
		mocks.streamSessionEvents.mockImplementation(async function* () {
			yield envelope(3, { type: "text_delta", delta: "B" });
			yield envelope(4, { type: "aborted", message: "Stopped", persisted: false });
		});

		const store = new ChatStoreImpl();
		void store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");
		await vi.waitFor(() => expect(store.streamingText).toBe("A"));
		const nowSpy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11_000);
		await store.handleAppResume();
		nowSpy.mockRestore();

		expect(mocks.streamSessionEvents).toHaveBeenCalledWith("session.jsonl", "turn-1", 2, expect.any(AbortSignal));
		expect(store.messages.at(-1)).toMatchObject({ role: "assistant", content: "AB", transient: true });
	});

	it("leaves a healthy, actively streaming owner alone on resume", async () => {
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "running" });
			yield envelope(2, { type: "text_delta", delta: "A" });
			await new Promise(() => {});
		});

		const store = new ChatStoreImpl();
		void store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");
		await vi.waitFor(() => expect(store.streamingText).toBe("A"));
		await store.handleAppResume();
		expect(mocks.streamSessionEvents).not.toHaveBeenCalled();
	});

	it("records where a tool call interrupted the assistant text", async () => {
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "running" });
			yield envelope(2, { type: "text_delta", delta: "before" });
			yield envelope(3, { type: "tool_start", toolCallId: "question-1", toolName: "ask_user_question", args: { questions: [] } });
			yield envelope(4, { type: "tool_end", toolCallId: "question-1", toolName: "ask_user_question", result: {}, isError: false });
			yield envelope(5, { type: "aborted", message: "Stopped", persisted: false });
		});

		const store = new ChatStoreImpl();
		await store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");

		expect(store.messages.at(-1)?.tools?.[0]).toMatchObject({
			toolCallId: "question-1",
			contentOffset: 6,
		});
	});

	it("publishes an ask-user-question row as soon as tool-call generation begins", async () => {
		let release!: () => void;
		const toolCallFinished = new Promise<void>((resolve) => { release = resolve; });
		let sawPreparingRow = false;
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "running" });
			yield envelope(2, { type: "tool_call_start", toolCallId: "question-1", toolName: "ask_user_question" });
			await toolCallFinished;
			yield envelope(3, { type: "aborted", message: "Stopped", persisted: false });
		});

		const store = new ChatStoreImpl();
		const unsubscribe = store.on("change", () => {
			if (store.streamingTrace.some((step) => step.toolCallId === "question-1" && step.status === "preparing")) {
				sawPreparingRow = true;
			}
		});
		const sending = store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");
		try {
			await vi.waitFor(() => expect(sawPreparingRow).toBe(true));
		} finally {
			release();
			unsubscribe();
		}
		await sending;
	});

	it("materializes the full answered questionnaire as soon as it is submitted", async () => {
		let releaseTool!: () => void;
		const toolFinished = new Promise<void>((resolve) => { releaseTool = resolve; });
		const params = {
			questions: [{
				question: "Choose one",
				header: "Choice",
				options: [
					{ label: "A", description: "First" },
					{ label: "B", description: "Second" },
				],
			}],
		};
		const result: QuestionnaireResult = {
			answers: [{ questionIndex: 0, question: "Choose one", kind: "option", answer: "B" }],
			cancelled: false,
		};
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "running" });
			yield envelope(2, { type: "text_delta", delta: "before" });
			yield envelope(3, { type: "tool_start", toolCallId: "question-tool", toolName: "ask_user_question", args: params });
			yield envelope(4, { type: "question", questionId: "question-card", params });
			await toolFinished;
			yield envelope(5, { type: "tool_end", toolCallId: "question-tool", toolName: "ask_user_question", result, isError: false });
			yield envelope(6, { type: "aborted", message: "Stopped", persisted: false });
		});

		const store = new ChatStoreImpl();
		const sending = store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");
		await vi.waitFor(() => expect(store.pendingQuestion?.questionId).toBe("question-card"));
		await store.submitQuestionResponse("question-card", result);

		expect(store.pendingQuestion).toBeNull();
		expect(store.activeTools).toHaveLength(0);
		expect(store.completedTools).toHaveLength(1);
		expect(answeredQuestionnaireFromTool(store.completedTools[0]!)).toEqual({
			questions: params.questions,
			result,
		});

		releaseTool();
		await sending;
	});

	it("restores the pending question when the submit fails before tool_end", async () => {
		let releaseTool!: () => void;
		let rejectSubmit!: (err: Error) => void;
		const toolFinished = new Promise<void>((resolve) => { releaseTool = resolve; });
		mocks.submitChatQuestion.mockReturnValue(new Promise((_, reject) => { rejectSubmit = reject; }));
		const params = {
			questions: [{
				question: "Choose one",
				header: "Choice",
				options: [{ label: "A", description: "First" }, { label: "B", description: "Second" }],
			}],
		};
		const result: QuestionnaireResult = {
			answers: [{ questionIndex: 0, question: "Choose one", kind: "option", answer: "B" }],
			cancelled: false,
		};
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "running" });
			yield envelope(2, { type: "tool_start", toolCallId: "question-tool", toolName: "ask_user_question", args: params });
			yield envelope(3, { type: "question", questionId: "question-card", params });
			await toolFinished;
			yield envelope(4, { type: "tool_end", toolCallId: "question-tool", toolName: "ask_user_question", result, isError: false });
			yield envelope(5, { type: "aborted", message: "Stopped", persisted: false });
		});

		const store = new ChatStoreImpl();
		const sending = store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");
		await vi.waitFor(() => expect(store.pendingQuestion?.questionId).toBe("question-card"));
		const submitting = store.submitQuestionResponse("question-card", result);
		await vi.waitFor(() => expect(store.completedTools).toHaveLength(1));
		rejectSubmit(new Error("network down"));
		await submitting;

		expect(store.pendingQuestion?.questionId).toBe("question-card");
		expect(store.completedTools).toHaveLength(0);
		expect(store.activeTools.map((tool) => tool.toolCallId)).toEqual(["question-tool"]);
		expect(store.streamingError).toBe("network down");

		releaseTool();
		await sending;
	});

	it("keeps the completed card when tool_end lands before a failed submit", async () => {
		let releaseTool!: () => void;
		let rejectSubmit!: (err: Error) => void;
		const toolFinished = new Promise<void>((resolve) => { releaseTool = resolve; });
		mocks.submitChatQuestion.mockReturnValue(new Promise((_, reject) => { rejectSubmit = reject; }));
		const params = {
			questions: [{
				question: "Choose one",
				header: "Choice",
				options: [{ label: "A", description: "First" }, { label: "B", description: "Second" }],
			}],
		};
		const result: QuestionnaireResult = {
			answers: [{ questionIndex: 0, question: "Choose one", kind: "option", answer: "B" }],
			cancelled: false,
		};
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "running" });
			yield envelope(2, { type: "tool_start", toolCallId: "question-tool", toolName: "ask_user_question", args: params });
			yield envelope(3, { type: "question", questionId: "question-card", params });
			await toolFinished;
			yield envelope(4, { type: "tool_end", toolCallId: "question-tool", toolName: "ask_user_question", result, isError: false });
			yield envelope(5, { type: "aborted", message: "Stopped", persisted: false });
		});

		const store = new ChatStoreImpl();
		const sending = store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");
		await vi.waitFor(() => expect(store.pendingQuestion?.questionId).toBe("question-card"));
		const submitting = store.submitQuestionResponse("question-card", result);
		releaseTool();
		// tool_end arrives while the answer POST is still in flight: the server
		// has already consumed the answer, so a client-side failure must not
		// resurrect the editable question. Wait for the stream to settle so the
		// trailing aborted event cannot overwrite the submit error.
		await sending;
		expect(store.messages.at(-1)?.tools).toHaveLength(1);
		rejectSubmit(new Error("network down"));
		await submitting;

		expect(store.pendingQuestion).toBeNull();
		expect(store.activeTools).toHaveLength(0);
		expect(store.messages.at(-1)?.tools?.[0]?.result).toEqual(result);
		expect(store.streamingError).toBe("network down");
	});

	it("does not replace a transient turn with stale canonical history", async () => {
		vi.useFakeTimers();
		try {
			mocks.streamChat.mockImplementation(async function* () {
				yield envelope(1, { type: "stream_state", status: "queued" });
				yield envelope(2, { type: "stream_state", status: "running" });
				yield envelope(3, { type: "text_delta", delta: "new reply" });
				yield envelope(4, { type: "done", fullText: "new reply", persisted: true, finalMessageCount: 4, finalSessionRevision: "4:4" });
			});
			mocks.getSession.mockResolvedValue({
				messages: [{ role: "assistant", content: "old", timestamp: 1 }],
				messageCount: 1,
				sessionRevision: "1:1",
			});

			const store = new ChatStoreImpl();
			const sending = store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");
			await vi.waitFor(() => expect(mocks.getSession).toHaveBeenCalled());
			await vi.runAllTimersAsync();
			await sending;
			expect(store.isSending).toBe(true);
			expect(store.canReconnect).toBe(true);
			expect(store.messages[0]).toMatchObject({ role: "user", content: "hello", transient: true });
			expect(store.streamingText).toBe("new reply");
			store.detach();
		} finally {
			vi.useRealTimers();
		}
	});

	it("pins a welcome-screen send and its images to the newly created session", async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => { release = resolve; });
		mocks.streamChat.mockImplementation(async function* () {
			await gate;
		});
		const images = [{ data: "aW1hZ2U=", mimeType: "image/png" }];
		const store = new ChatStoreImpl();
		const sending = store.send("describe", images, "created-session.jsonl", undefined, undefined, undefined, "course_1");

		await vi.waitFor(() => expect(mocks.streamChat).toHaveBeenCalled());
		expect(mocks.streamChat).toHaveBeenCalledWith(
			"describe",
			"created-session.jsonl",
			CLIENT_REQUEST_ID,
			expect.any(AbortSignal),
			images,
			undefined,
			undefined,
			undefined,
			"course_1",
		);

		store.detach();
		release();
		await sending;
	});

	it("falls back to a generated request id when crypto.randomUUID is unavailable", async () => {
		vi.mocked(globalThis.crypto.randomUUID).mockImplementationOnce(() => {
			throw new Error("randomUUID unavailable");
		});
		let generatedRequestId = "";
		mocks.streamChat.mockImplementation(async function* (_prompt, sessionId, clientRequestId) {
			generatedRequestId = clientRequestId;
			yield {
				eventId: 1,
				sessionId,
				turnId: "turn-fallback",
				clientRequestId,
				event: { type: "aborted", message: "Stopped", persisted: false },
			};
		});

		const store = new ChatStoreImpl();
		await store.send("hello", undefined, undefined, undefined, undefined, undefined, "course_1");

		expect(generatedRequestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
		expect(store.isSending).toBe(false);
	});

	it("removes the edited user turn and every later message from the active branch", () => {
		const store = new ChatStoreImpl();
		store.loadHistory([
			{ role: "assistant", content: "36 / (9 - 3) * 2 = ?", timestamp: 1, entryId: "question" },
			{ role: "user", content: "12", timestamp: 2, entryId: "answer-12", parentEntryId: "question" },
			{ role: "assistant", content: "Correct. Which option is an equation?", timestamp: 3, entryId: "choice" },
			{ role: "user", content: "8", timestamp: 4, entryId: "appended-8", parentEntryId: "choice" },
		], "session.jsonl");

		expect(store.branchBefore("answer-12")).toBe(true);
		expect(store.messages).toEqual([
			{ role: "assistant", content: "36 / (9 - 3) * 2 = ?", timestamp: 1, entryId: "question" },
		]);
		expect(store.pendingQuestion).toBeNull();
	});

	it("derives the retry prompt from history so regenerate survives a reload", () => {
		const store = new ChatStoreImpl();
		store.loadHistory([
			{ role: "user", content: "讲解一次函数", timestamp: 1 },
			{ role: "assistant", content: "好的，先看定义。", timestamp: 2 },
		], "session.jsonl");

		expect(store.lastUserPrompt).toBe("讲解一次函数");
	});

	it("keeps regenerate unavailable when the last user turn is not replayable", () => {
		const store = new ChatStoreImpl();
		store.loadHistory([
			{ role: "user", content: "来自飞书的问题", timestamp: 1, channel: "feishu" },
			{ role: "assistant", content: "回答", timestamp: 2 },
		], "session.jsonl");

		expect(store.lastUserPrompt).toBeNull();
	});

	it("rechecks isSending after the async session-store import", async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => { release = resolve; });
		mocks.streamChat.mockImplementation(async function* () {
			await gate;
		});
		const store = new ChatStoreImpl();
		const first = store.send("first", undefined, undefined, undefined, undefined, undefined, "course_1");
		const second = store.send("second", undefined, undefined, undefined, undefined, undefined, "course_1");

		await vi.waitFor(() => expect(mocks.streamChat).toHaveBeenCalledTimes(1));
		expect(store.messages.filter((message) => message.role === "user")).toHaveLength(1);

		store.detach();
		release();
		await Promise.all([first, second]);
	});
});

describe("ChatStore edit branch commit check (E1.1)", () => {
	beforeEach(() => {
		mocks.streamChat.mockReset();
		mocks.getSession.mockResolvedValue({ messages: [], messageCount: 0, sessionRevision: "0:0" });
	});

	it("forwards the branch marker to the stream request", async () => {
		mocks.getSession.mockResolvedValue({
			messages: [
				{ role: "user", content: "修改后的问题", timestamp: 1, complete: true },
				{ role: "assistant", content: "ok", timestamp: 2, complete: true },
			],
			messageCount: 2,
			sessionRevision: "2:1",
		});
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "done", fullText: "ok", persisted: true, finalMessageCount: 2, finalSessionRevision: "2:1" });
		});
		const store = new ChatStoreImpl();
		await store.send("修改后的问题", undefined, undefined, undefined, "marker-1", undefined, "course_1");
		expect(mocks.streamChat).toHaveBeenCalledWith(
			"修改后的问题", "session.jsonl", expect.any(String), expect.any(AbortSignal), undefined, undefined, "marker-1", undefined, "course_1",
		);
		expect(store.lastSendOutcome).toBe("completed");
		expect(store.lastTerminalCode).toBeNull();
	});

	it("keeps the stale-branch code from an aborted terminal event", async () => {
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "queued" });
			yield envelope(2, {
				type: "aborted",
				message: "会话历史已被其他操作改变",
				code: "stale_branch",
				persisted: false,
			});
		});
		const store = new ChatStoreImpl();
		await store.send("修改后的问题", undefined, undefined, undefined, "marker-1", undefined, "course_1");
		expect(store.lastSendOutcome).toBe("aborted");
		expect(store.lastTerminalCode).toBe("stale_branch");
	});

	it("forwards a recommendation action on the turn and keeps it for a retry", async () => {
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "stream_state", status: "running" });
			yield envelope(2, { type: "done", fullText: "ok", persisted: true, finalMessageCount: 2, finalSessionRevision: "2:1" });
		});
		const store = new ChatStoreImpl();
		const action = {
			concept_id: "concept_a",
			action: "learn" as const,
			reason_code: "active_misconception" as const,
			course_id: "course_english",
		};
		await store.send("针对性学习", undefined, undefined, undefined, undefined, action, "course_english");
		expect(mocks.streamChat).toHaveBeenLastCalledWith(
			"针对性学习", "session.jsonl", expect.any(String), expect.any(AbortSignal),
			undefined, undefined, undefined, action, "course_english",
		);

		// The retry of the same turn must not silently lose the action: the
		// server would otherwise receive a plain prompt with no verified block.
		await store.retry();
		expect(mocks.streamChat).toHaveBeenLastCalledWith(
			"针对性学习", "session.jsonl", expect.any(String), expect.any(AbortSignal),
			undefined, undefined, undefined, action, "course_english",
		);
	});

	it("does not keep a stale code from the previous send", async () => {
		mocks.streamChat.mockImplementation(async function* () {
			yield envelope(1, { type: "aborted", message: "Stopped", persisted: false });
		});
		const store = new ChatStoreImpl();
		await store.send("first", undefined, undefined, undefined, undefined, undefined, "course_1");
		expect(store.lastTerminalCode).toBeNull();
	});

	it("B01/B02/B07: a model_not_configured preflight refusal leaves no fake user/assistant message and keeps the error code", async () => {
		const message = "尚未配置 AI 模型，请先完成模型设置后再开始学习。";
		mocks.streamChat.mockImplementation(async function* () {
			throw new ApiError(409, message, { error: "model_not_configured", code: "model_not_configured", message, action: "open_model_settings" });
		});
		const store = new ChatStoreImpl();
		const outcome = await store.send("请解释 Python 变量", undefined, undefined, undefined, undefined, undefined, "course_1");
		expect(outcome).toMatchObject({ attempted: true, outcome: "error", terminalCode: "model_not_configured" });
		expect(store.messages).toEqual([]);
		expect(store.streamingError).toBe(message);
		expect(store.lastTerminalCode).toBe("model_not_configured");
		expect(store.lastSendOutcome).toBe("error");
		expect(store.isSending).toBe(false);
		// No fake reply, question card or recovery attempt was created.
		expect(store.pendingQuestion).toBeNull();
		expect(mocks.getChatStatus).not.toHaveBeenCalled();
	});
});
