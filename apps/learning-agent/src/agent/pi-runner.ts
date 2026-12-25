import { resolveCapabilities, learningToolNames, LEARNING_SYSTEM_PROMPT } from "../shared/capabilities.js";
import type { ModelCompletionOutcome, ModelCompletionRequest } from "../shared/model-completion.js";
import type { LearningModelIdentity } from "../memory/learner/types.js";
import {
	createAgentSessionFromServices,
	createAgentSessionRuntime,
	createAgentSessionServices,
	getAgentDir,
	initTheme,
	ModelRegistry,
	type ModelRuntime,
	SessionManager,
	SettingsManager,
	type AgentSession,
	type AgentSessionEvent,
	type AgentSessionRuntime,
	type AgentSessionRuntimeDiagnostic,
	type ExtensionFactory,
	type SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import { complete, completeSimple } from "@earendil-works/pi-ai/compat";
import type { AssistantMessage, ImageContent, Model, UserMessage } from "@earendil-works/pi-ai";
import { basename, join, resolve } from "node:path";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createInnoExtension, expandInnoSlashCommand, INNO_SLASH_COMMAND_NAMES, type ConfigHolder, type InnoExtensionDeps } from "./inno-extension.js";
import { manualThinkingLevelMap, sideChannelThinking } from "./thinking-settings.js";
import { createObservabilityExtension, createPromptObserver, obsLogger } from "./observability-extension.js";
import { getModelConfigStatus } from "../shared/model-config.js";
import { ModelNotConfiguredError } from "../shared/model-errors.js";
import type { InnoConfig } from "../config.js";
import type { RuntimePaths } from "../runtime.js";
import { ensureDir } from "../storage/file-store.js";
import { logger } from "../logger.js";
import { QueueTaskCancelledError, SessionQueue, type QueueTaskOptions } from "./session-queue.js";
import { sessionLifecycle, NoReplacementSessionError, ReplacementCreationError } from "./session-lifecycle.js";
export { QueueTaskCancelledError, type QueueTaskOptions } from "./session-queue.js";
export { SessionUnavailableError } from "./session-lifecycle.js";

let _runtime: AgentSessionRuntime | null = null;
const _queue = new SessionQueue();
let _workspaceDir = "";
let _currentCwd = "";
let _configHolder: ConfigHolder | null = null;
let _cwdResolver: ((sessionPath: string) => string | null) | null = null;
let _activePromptToken: string | null = null;
/** Server-side observer for metadata that must cover every prompt entrypoint. */
let _promptEventObserver: ((event: AgentSessionEvent, sessionPath: string | null) => void) | null = null;
/** Provider IDs registered into the active model registry by Inno's config. */
const _registeredProviderIds = new Set<string>();

/**
 * pi >= 0.80.8 removed `modelRegistry` from AgentSession/AgentSessionServices
 * in favour of the async `modelRuntime`. `ModelRegistry` remains as the
 * synchronous facade the SDK itself exposes to extensions, so we wrap the
 * runtime on demand — it is a stateless delegate, cheap to construct.
 */
function registryOf(source: { modelRuntime: ModelRuntime }): ModelRegistry {
	return new ModelRegistry(source.modelRuntime);
}

export type RuntimeChannelHint = "web" | "feishu" | "wechat" | "qq" | "scheduler" | "cli" | "unknown";

/**
 * Register a callback that maps a session file path → the absolute cwd the
 * agent should use when that session is active. Returning null falls back to
 * the workspace root configured at boot.
 */
export function setWorkspaceCwdResolver(fn: ((sessionPath: string) => string | null) | null): void {
	_cwdResolver = fn;
}

/**
 * Observe raw agent events without changing prompt output or stream delivery.
 * The server uses this for workspace activity metadata so channel, scheduler,
 * and non-streaming prompts are tracked alongside web streams.
 */
export function setPromptEventObserver(
	observer: ((event: AgentSessionEvent, sessionPath: string | null) => void) | null,
): void {
	_promptEventObserver = observer;
}

function notifyPromptEvent(event: AgentSessionEvent): void {
	if (!_promptEventObserver) return;
	try {
		_promptEventObserver(event, _runtime?.session.sessionFile ?? null);
	} catch (err) {
		logger.warn({ err, eventType: event.type }, "prompt event observer failed");
	}
}

function resolveCwdFor(sessionPath: string | null | undefined): string {
	if (!sessionPath) return _workspaceDir;
	if (_cwdResolver) {
		try {
			const resolved = _cwdResolver(sessionPath);
			if (resolved) return resolved;
		} catch (err) {
			logger.warn({ err }, "cwd resolver error");
		}
	}
	return _workspaceDir;
}

async function switchToSession(sessionPath: string, opts?: { force?: boolean; cwdOverride?: string }): Promise<void> {
	if (!_runtime) throw new Error("Session not initialized");
	const target = resolve(sessionPath);
	const current = _runtime.session.sessionFile ? resolve(_runtime.session.sessionFile) : null;
	const desiredCwd = opts?.cwdOverride ? resolve(opts.cwdOverride) : resolveCwdFor(target);
	const needsPathSwitch = current !== target;
	const needsCwdSwitch = desiredCwd !== _currentCwd;
	if (!needsPathSwitch && !needsCwdSwitch && !opts?.force) return;
	await _runtime.switchSession(target, { cwdOverride: desiredCwd });
	_currentCwd = desiredCwd;
}

export type SessionEditErrorCode =
	| "entry_not_found"
	| "not_user_message"
	| "not_active_branch"
	/** The caller expected the active branch head to still be its branch marker. */
	| "stale_branch";

export class SessionEditError extends Error {
	constructor(public readonly code: SessionEditErrorCode, message: string) {
		super(message);
		this.name = "SessionEditError";
	}
}

export function isQueueTaskCancelled(err: unknown): boolean {
	return err instanceof QueueTaskCancelledError;
}

function enqueue<T>(task: () => Promise<T>, opts?: QueueTaskOptions): Promise<T> {
	return _queue.enqueue(task, opts);
}

/**
 * Re-validate a target session at the moment a queued task is allowed to run.
 *
 * HTTP handlers check existence and deletion state before enqueueing, but the
 * task can wait behind a long turn. By then the file may be gone (or the id may
 * be tombstoned) and `switchToSession` would bind the runtime to a missing path
 * — the SDK accepts it and recreates the file on the next write. Every entry
 * point that can rebind the runtime calls this inside its own queue slot.
 */
function assertSessionFileUsable(sessionPath: string): void {
	sessionLifecycle.assertFileUsable(sessionPath);
}

/**
 * Verify a prompt is still being appended to the conversation branch the client
 * branched into, inside the same queue slot that will run it.
 *
 * Editing a turn is a two-request flow: branch, then send the replacement. A
 * concurrent branch/activation can land in that window; appending anyway would
 * attach the edited question to a context the learner never saw. The marker id
 * persisted by `branchSessionBeforeUserMessage` is the branch head, so it stops
 * matching as soon as anything else touched this session's tree.
 */
function assertActiveBranchMarker(markerId: string | undefined): void {
	if (!markerId) return;
	const branch = getSession().sessionManager.getBranch();
	const leaf = branch[branch.length - 1];
	if (!leaf || leaf.id !== markerId) {
		throw new SessionEditError("stale_branch", "会话历史已被其他操作改变，无法把这条消息追加到原来的上下文。");
	}
}

/**
 * Initialize an AgentSessionRuntime for server use.
 * This matches CLI's PI runtime model (runtime + services + session replacement).
 */
/**
 * Sync the managed `+codemode` entry in PI's settings.json `defaultTools`
 * with the `plugins.codemode.enabled` toggle. Codemode registers its tool
 * inactive; `defaultTools` is the activation mechanism for both entry points
 * (server sessions resolve the loadout from SettingsManager, CLI `main()`
 * reads the same settings.json), so this one key covers both modes.
 *
 * Rules:
 * - enabled: append `+codemode` to an all-`+/-` list (or create the key);
 *   append plain `codemode` to a plain-name list (the two forms cannot be
 *   mixed per pi's `--tools` semantics).
 * - disabled: remove the `+codemode`/`codemode` entries we manage; if the
 *   list becomes empty the key is deleted. A hand-added codemode entry is
 *   treated as managed too — this key is owned by the toggle, like the
 *   managed permission-system template.
 *
 * Called from both server (initSession) and CLI (cli.ts) bootstrap, before
 * SettingsManager is constructed.
 */
export function syncCodemodeDefaultTools(agentDir: string, enabled: boolean): void {
	const settingsPath = join(agentDir, "settings.json");
	let settings: Record<string, unknown> = {};
	if (existsSync(settingsPath)) {
		try {
			settings = JSON.parse(readFileSync(settingsPath, "utf-8")) as Record<string, unknown>;
		} catch {
			// corrupt file — start from an empty object below
			settings = {};
		}
	}
	const current = Array.isArray(settings.defaultTools)
		? (settings.defaultTools as unknown[]).filter((e): e is string => typeof e === "string")
		: undefined;
	let next: string[] | undefined;
	if (enabled) {
		if (current === undefined) {
			next = ["+codemode"];
		} else if (current.some((e) => e === "+codemode" || e === "codemode")) {
			return; // already active — leave the file untouched
		} else {
			const isAdjustForm = current.every((e) => e.startsWith("+") || e.startsWith("-"));
			next = [...current, isAdjustForm ? "+codemode" : "codemode"];
		}
	} else {
		if (current === undefined) return; // nothing to remove
		next = current.filter((e) => e !== "+codemode" && e !== "codemode");
		if (next.length === current.length) return; // not present — untouched
	}
	if (next !== undefined && next.length > 0) {
		settings.defaultTools = next;
	} else {
		delete settings.defaultTools;
	}
	writeFileSync(settingsPath, JSON.stringify(settings, null, 2), "utf-8");
	logger.info({ enabled, path: settingsPath }, "codemode defaultTools synced");
}

/**
 * Write a default {@code retry.provider.timeoutMs} into the PI SDK settings
 * file when none is configured yet.  This gives every provider request a hard
 * deadline so that stalled LLM connections don't leak when the HTTP client
 * (gateway / browser) has already disconnected.
 *
 * When the user already has an explicit value in settings.json it is left
 * untouched.
 */
function applyDefaultProviderTimeout(agentDir: string, defaultMs: number): void {
	const settingsPath = join(agentDir, "settings.json");
	let settings: Record<string, unknown> = {};
	if (existsSync(settingsPath)) {
		try {
			settings = JSON.parse(readFileSync(settingsPath, "utf-8")) as Record<string, unknown>;
		} catch {
			// corrupt file — overwrite below
		}
	}
	const retry = (settings.retry ??= {}) as Record<string, unknown>;
	const provider = (retry.provider ??= {}) as Record<string, unknown>;
	if (provider.timeoutMs === undefined) {
		provider.timeoutMs = defaultMs;
		writeFileSync(settingsPath, JSON.stringify(settings, null, 2), "utf-8");
		logger.info(
			{ timeoutMs: defaultMs, path: settingsPath },
			"provider retry timeoutMs set to default",
		);
	}
}

export async function initSession(
	config: InnoConfig,
	paths: RuntimePaths,
	options?: { sandbox?: boolean; extensionDeps?: InnoExtensionDeps; capabilities?: import("../shared/capabilities.js").EffectiveCapabilities },
): Promise<AgentSession> {
	ensureDir(paths.sessionDir);
	ensureDir(paths.learnerDataDir);
	ensureDir(paths.skillsDir);
	ensureDir(paths.workspaceDir);

	const capabilities = options?.capabilities ?? resolveCapabilities(config);
	const cwd = paths.workspaceDir;
	const agentDir = getAgentDir();
	const configHolder: ConfigHolder = { current: config };
	const innoExtension = createInnoExtension(configHolder, paths, { ...options?.extensionDeps, capabilities });

	// Build extension factories list
	const observabilityExtension = createObservabilityExtension();
	const extensionFactories: ExtensionFactory[] = [observabilityExtension, innoExtension];
	// Ensure provider requests have a reasonable timeout so that stalled
	// LLM connections don't leak when the client disconnects (e.g. gateway
	// timeout before the model finishes thinking). The value is only applied
	// as a default — explicit user configuration in settings.json takes
	// precedence.
	const DEFAULT_PROVIDER_TIMEOUT_MS = 600_000; // 10 min
	applyDefaultProviderTimeout(agentDir, DEFAULT_PROVIDER_TIMEOUT_MS);

	// Sync the codemode activation entry before SettingsManager is created so
	// the loadout picks it up for every session (boot + replacements).

	// Re-create settingsManager so it picks up any defaults we just wrote.
	const settingsManager = SettingsManager.create(cwd, agentDir);

	const createRuntime = async ({
		cwd,
		agentDir,
		sessionManager,
		sessionStartEvent,
	}: {
		cwd: string;
		agentDir: string;
		sessionManager: SessionManager;
		sessionStartEvent?: SessionStartEvent;
	}) => {
		const services = await createAgentSessionServices({
			cwd,
			agentDir,
			settingsManager,
			resourceLoaderOptions: {
				extensionFactories,
				additionalSkillPaths: [],
				noExtensions: true,
				noContextFiles: true,
				additionalExtensionPaths: [],
				additionalPromptTemplatePaths: [],
				additionalThemePaths: [],
				systemPrompt: LEARNING_SYSTEM_PROMPT,
				appendSystemPrompt: [],
				disabledBuiltinExtensions: ["mcp", "codemode", "tool-search", "llama.cpp"],
				noSkills: true,
				noPromptTemplates: true,
				noThemes: true,
			},
		});
		// Register Inno's configured providers into the fresh services registry so
		// that find() below can locate the current default model — even if it was
		// switched *after* initSession was called (the closure-captured `config`
		// reference goes stale once server.ts reassigns its own `config` variable
		// via saveConfig, which returns a new normalised object).
		const currentConfig = configHolder.current;
		const registry = registryOf(services);
		for (const [providerId, providerConfig] of Object.entries(currentConfig.providers)) {
			registry.registerProvider(providerId, {
				baseUrl: providerConfig.baseUrl,
				apiKey: providerConfig.apiKey || "local",
				api: providerConfig.api ?? "openai-completions",
				headers: providerConfig.headers,
				authHeader: providerConfig.authHeader,
				models: providerConfig.models.map(modelConfigToProviderModel),
			});
			_registeredProviderIds.add(providerId);
		}
		// refresh() became async in pi 0.80.8 — must await so find() below sees
		// the freshly loaded models.json.
		await registry.refresh();
		const defaultModel = registry.find(currentConfig.defaultProvider, currentConfig.defaultModel);
		const created = await createAgentSessionFromServices({
			services,
			noTools: "all" as const,
			tools: learningToolNames(capabilities),
			sessionManager,
			sessionStartEvent,
			model: defaultModel,
		});
		const diagnostics: AgentSessionRuntimeDiagnostic[] = [...services.diagnostics];
		return {
			...created,
			services,
			diagnostics,
		};
	};

	const sessionManager = SessionManager.create(cwd, paths.sessionDir);
	const runtime = await createAgentSessionRuntime(createRuntime, {
		cwd,
		agentDir,
		sessionManager,
	});
	const session = runtime.session;

	// session_start is emitted only from bindExtensions. Bind the boot session
	// AND every later replacement session (newSession/switchSession): the SDK
	// recreates the session object on replacement, and without rebind no
	// session_start is ever emitted for it — extensions that initialize on
	// session_start then stay dead for the rest of the process. (This is what
	// made pi-mcp-adapter's proxy tool return "MCP not initialized" after the
	// first "new chat".)
	const bindSessionExtensions = async (target: AgentSession): Promise<void> => {
		const model = target.model;
		const preference = model && configHolder.current.providers[model.provider]?.models.find(m => m.id === model.id);
		if (preference?.reasoning && preference.thinkingLevel !== undefined) target.setThinkingLevel(preference.thinkingLevel);
		await target.bindExtensions({
			commandContextActions: {
				waitForIdle: () => target.agent.waitForIdle(),
				newSession: async () => {
					await runtime.newSession();
					return { cancelled: false };
				},
				fork: async () => ({ cancelled: true }),
				navigateTree: async () => ({ cancelled: true }),
				switchSession: async (sessionPath) => {
					await switchToSession(sessionPath);
					return { cancelled: false };
				},
				reload: async () => {
					await runtime.session.reload();
				},
			},
			onError: (err) => {
				logger.error({ err }, "agent extension error");
			},
		});
	};
	// pi-sandbox's session_start handler ends with an unguarded
	// `ctx.ui.setStatus("sandbox", ctx.ui.theme.fg(...))`. In headless server
	// mode the PI theme is never initialized, so the theme proxy getter throws
	// ("Theme not initialized"), the handler's catch flips `sandboxEnabled`
	// back to false, and every sandboxed bash call silently falls back to the
	// plain local bash tool — the sandbox never enforces anything. Initializing
	// a headless theme lets the handler complete; the theme lives on a
	// globalThis Symbol.for key, so the jiti-loaded plugin sees it too.
	if (options?.sandbox) {
		try {
			initTheme();
		} catch {
			// Cosmetic only — the theme exists so extension UI calls don't throw.
		}
	}
	await bindSessionExtensions(session);
	runtime.setRebindSession(bindSessionExtensions);

	_runtime = runtime;
	_configHolder = configHolder;
	_workspaceDir = paths.workspaceDir;
	_currentCwd = cwd;

	const providerCount = Object.keys(config.providers).length;
	const modelCount = Object.values(config.providers).reduce((sum, p) => sum + p.models.length, 0);
	logger.info({ providerCount, modelCount, defaultProvider: config.defaultProvider, defaultModel: config.defaultModel, sandbox: Boolean(options?.sandbox) }, "Agent session initialized");

	return runtime.session;
}

function modelConfigToProviderModel(model: InnoConfig["providers"][string]["models"][number]) {
	return {
		id: model.id,
		name: model.name,
		reasoning: model.reasoning,
		...(model.api ? { api: model.api } : {}),
		// Magpie serves Anthropic Messages at the gateway root and OpenAI
		// protocols under /v1, so the base URL is per-model for such catalogs.
		...(model.baseUrl ? { baseUrl: model.baseUrl } : {}),
		thinkingLevelMap: manualThinkingLevelMap(model.thinkingLevel),
		input: model.input,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
		compat: {
			supportsDeveloperRole: false,
		},
	};
}

/**
 * Re-register configured providers for the active runtime after config changes.
 * Bypasses the enqueue queue — this is pure in-memory registry work and must
 * not block on a running prompt.
 */
export async function refreshConfiguredProviders(config: InnoConfig): Promise<void> {
	if (!_runtime) throw new Error("Session not initialized. Call initSession() first.");
	if (_configHolder) _configHolder.current = config;

	// Drop providers that were registered before but are no longer in config.
	// registerProvider replaces a provider's models, so a deleted model inside a
	// surviving provider is handled by re-registering below — but a fully removed
	// provider must be explicitly unregistered or its models linger in the
	// registry (and keep showing up in getAvailableModels / the settings UI).
	const registry = registryOf(_runtime.session);
	for (const providerId of _registeredProviderIds) {
		if (!config.providers[providerId]) {
			registry.unregisterProvider(providerId);
			_registeredProviderIds.delete(providerId);
		}
	}

	const providerIds: string[] = [];
	let modelCount = 0;
	for (const [providerId, providerConfig] of Object.entries(config.providers)) {
		registry.registerProvider(providerId, {
			baseUrl: providerConfig.baseUrl,
			apiKey: providerConfig.apiKey || "local",
			api: providerConfig.api ?? "openai-completions",
			headers: providerConfig.headers,
			authHeader: providerConfig.authHeader,
			models: providerConfig.models.map(modelConfigToProviderModel),
		});
		_registeredProviderIds.add(providerId);
		providerIds.push(providerId);
		modelCount += providerConfig.models.length;
	}
	await registry.refresh();
	logger.info({ providerIds, modelCount }, "Providers refreshed");
}

export function syncConfig(config: InnoConfig): void {
	if (_configHolder) _configHolder.current = config;
}

/**
 * Read runtime metadata without forcing Agent startup.
 */
export function getSessionIfInitialized(): AgentSession | null {
	return _runtime?.session ?? null;
}

/** Get the singleton runtime session. Throws if not initialized. */
export function getSession(): AgentSession {
	if (!_runtime) throw new Error("Session not initialized. Call initSession() first.");
	return _runtime.session;
}

/** Whether the live config points at a real model (not the first-run placeholder). */
export function isModelConfigured(): boolean {
	const config = _configHolder?.current;
	if (!config) return false;
	return getModelConfigStatus(config).configured;
}

/**
 * Refuse a model call before it reaches the provider when no real model is
 * configured. The first-run placeholder points at a discard port; letting a
 * turn run against it burns the retry budget and reports a misleading
 * connection error. Callers map ModelNotConfiguredError to the settings prompt.
 */
function assertModelConfigured(): void {
	const config = _configHolder?.current;
	if (!config) return;
	const status = getModelConfigStatus(config);
	if (!status.configured) throw new ModelNotConfiguredError(status.message);
}

export interface SlashCommandItem {
	/** Command name without the leading slash. Skills use the `skill:<name>` form. */
	name: string;
	description?: string;
	source: "extension" | "prompt" | "skill";
	/**
	 * Extension commands safe to offer in the web composer. Inno's own
	 * commands (registered in inno-extension.ts, matched by
	 * INNO_SLASH_COMMAND_NAMES) expand into a normal turn via
	 * ctx.sendUserMessage; bundled plugins' commands are TUI overlays
	 * gated on ctx.hasUI and would no-op server-side.
	 */
	webSafe?: boolean;
}

/**
 * List the slash commands the current runtime session would actually dispatch
 * or expand in `session.prompt()`: extension commands (pi.registerCommand),
 * prompt templates, and skills (invoked as `/skill:<name>`). PI's builtin
 * commands (/model, /new, ...) are TUI-only and intentionally excluded — the
 * web UI re-implements those as app-level actions. Returns [] before the
 * session is initialized. All reads are in-memory and safe during streaming.
 */
export function listSlashCommands(): SlashCommandItem[] {
	let session: AgentSession;
	try {
		session = getSession();
	} catch {
		return [];
	}
	const items: SlashCommandItem[] = [];
	try {
		for (const command of session.extensionRunner.getRegisteredCommands()) {
			items.push({
				name: command.invocationName,
				description: command.description,
				source: "extension",
				webSafe: INNO_SLASH_COMMAND_NAMES.has(command.invocationName),
			});
		}
	} catch {
		// A mid-reload runner may throw; commands are best-effort listing.
	}
	for (const template of session.promptTemplates ?? []) {
		items.push({ name: template.name, description: template.description, source: "prompt" });
	}
	try {
		for (const skill of session.resourceLoader.getSkills().skills) {
			items.push({ name: `skill:${skill.name}`, description: skill.description, source: "skill" });
		}
	} catch {
		// Skills listing should never break the endpoint.
	}
	return items;
}

function nativeImagesForSession(
	session: AgentSession,
	images?: ImageContent[],
): ImageContent[] | undefined {
	if (!images?.length) return undefined;
	if (modelAllowsNativeImages(session)) return images;
	logger.info(
		{
			provider: session.model?.provider,
			model: session.model?.id,
			imageCount: images.length,
		},
		"native image payload omitted for text-only model; workspace OCR fallback remains available",
	);
	return undefined;
}

const rejectedNativeImageModels = new WeakMap<AgentSession, Set<string>>();

export function nativeImageModelKey(session: AgentSession): string {
	return JSON.stringify([
		session.model?.provider ?? "unknown",
		session.model?.baseUrl ?? "unknown",
		session.model?.id ?? "unknown",
	]);
}

function hasRejectedNativeImages(session: AgentSession): boolean {
	return rejectedNativeImageModels.get(session)?.has(nativeImageModelKey(session)) ?? false;
}

function rememberNativeImageRejection(session: AgentSession): void {
	const rejected = rejectedNativeImageModels.get(session) ?? new Set<string>();
	rejected.add(nativeImageModelKey(session));
	rejectedNativeImageModels.set(session, rejected);
}

function modelAllowsNativeImages(session: AgentSession): boolean {
	return Boolean(
		session.model?.input.includes("image") &&
		!hasRejectedNativeImages(session),
	);
}

type AgentMessages = AgentSession["agent"]["state"]["messages"];

function isImageBlock(item: unknown): boolean {
	return Boolean(
		item && typeof item === "object" &&
		["image", "image_url"].includes(String((item as { type?: unknown }).type)),
	);
}

function messageHasImageBlock(message: unknown): boolean {
	const content = (message as { content?: unknown }).content;
	return Array.isArray(content) && content.some(isImageBlock);
}

/** Index of the last user message (the current turn), or -1. */
function lastUserMessageIndex(messages: AgentMessages): number {
	for (let index = messages.length - 1; index >= 0; index--) {
		if (messages[index].role === "user") return index;
	}
	return -1;
}

/**
 * Image blocks anywhere in the context except the current turn's user
 * message. History images are re-sent with every request, so they are what
 * makes follow-up turns 413 even when the current turn carries no image.
 */
function hasHistoryImageBlocks(messages: AgentMessages): boolean {
	const currentTurn = lastUserMessageIndex(messages);
	return messages.some((message, index) => index !== currentTurn && messageHasImageBlock(message));
}

const NATIVE_IMAGE_OMITTED_NOTICE = [
	"[当前 Provider 无法接收图片内容，因此这张图片没有发送给模型。",
	"你并没有看到图片；不要猜测或声称已经看到，也不要描述图片内容。",
	"可以请用户用文字描述题目或粘贴文字内容。]",
].join("");

const HISTORY_IMAGE_OMITTED_NOTICE = [
	"[较早轮次的图片已从本次请求的上下文中移除（请求体过大）。",
	"你当前只能看到本轮新发送的图片；不要声称看到了被移除的历史图片。]",
].join("");

function withoutNativeImageBlocks(messages: AgentMessages): AgentMessages {
	return messages.map((message) => {
		const content = (message as { content?: unknown }).content;
		if (!Array.isArray(content)) return message;
		const filtered = content.filter((item) => !isImageBlock(item));
		if (filtered.length === content.length) return message;
		return {
			...message,
			content: filtered.length > 0
				? [...filtered, { type: "text", text: NATIVE_IMAGE_OMITTED_NOTICE }]
				: [{ type: "text", text: NATIVE_IMAGE_OMITTED_NOTICE }],
		};
	}) as AgentMessages;
}

/**
 * Strip image blocks from history only, keeping the current turn's images.
 * Used for the first retry after an oversized-body (413) rejection so a
 * vision turn keeps its own images while the accumulated history shrinks.
 */
function withoutHistoryImageBlocks(messages: AgentMessages): AgentMessages {
	const currentTurn = lastUserMessageIndex(messages);
	return messages.map((message, index) => {
		if (index === currentTurn) return message;
		const content = (message as { content?: unknown }).content;
		if (!Array.isArray(content)) return message;
		const filtered = content.filter((item) => !isImageBlock(item));
		if (filtered.length === content.length) return message;
		return {
			...message,
			content: filtered.length > 0
				? [...filtered, { type: "text", text: HISTORY_IMAGE_OMITTED_NOTICE }]
				: [{ type: "text", text: HISTORY_IMAGE_OMITTED_NOTICE }],
		};
	}) as AgentMessages;
}

async function promptWithoutNativeImages(
	session: AgentSession,
	prompt: string,
): Promise<void> {
	const originalTransform = session.agent.transformContext;
	session.agent.transformContext = async (messages, signal) => {
		const transformed = originalTransform
			? await originalTransform(messages, signal)
			: messages;
		return withoutNativeImageBlocks(transformed);
	};
	try {
		await session.prompt(prompt);
	} finally {
		session.agent.transformContext = originalTransform;
	}
}

/**
 * Append a text block to the last user message of the outgoing model context.
 * Used for structured chat attachments: the persisted session keeps the user's
 * original prompt verbatim while the model-visible copy carries the validated
 * file-binding context. Copy-on-write — the source message list is untouched,
 * so retries that re-run the transform never accumulate the block.
 */
function appendToLastUserMessage(messages: AgentMessages, extra: string): AgentMessages {
	for (let i = messages.length - 1; i >= 0; i--) {
		const message = messages[i] as { role?: string; content?: unknown };
		if (message.role !== "user") continue;
		const copy = [...messages];
		if (typeof message.content === "string") {
			copy[i] = { ...messages[i], content: `${message.content}\n\n${extra}` } as AgentMessages[number];
		} else if (Array.isArray(message.content)) {
			copy[i] = {
				...messages[i],
				content: [...message.content, { type: "text" as const, text: extra }],
			} as AgentMessages[number];
		} else {
			continue;
		}
		return copy;
	}
	return messages;
}

/**
 * Run `run` with a temporary transformContext that appends the attachment
 * context block to the last user message just before it reaches the model.
 * Composes with the image-fallback transform (which may wrap the same hook):
 * whichever wrapper is installed first becomes the other's "original", so
 * both effects apply and both are restored in order.
 */
async function withAttachmentContext(
	session: AgentSession,
	attachmentContext: string | undefined,
	run: () => Promise<void>,
): Promise<void> {
	if (!attachmentContext) {
		await run();
		return;
	}
	const originalTransform = session.agent.transformContext;
	session.agent.transformContext = async (messages, signal) => {
		const transformed = originalTransform
			? await originalTransform(messages, signal)
			: messages;
		return appendToLastUserMessage(transformed, attachmentContext);
	};
	try {
		await run();
	} finally {
		session.agent.transformContext = originalTransform;
	}
}

/**
 * Send the prompt with the current turn's images but history image blocks
 * stripped — the first retry after an oversized-body (413) rejection.
 */
async function promptWithTrimmedHistoryImages(
	session: AgentSession,
	prompt: string,
	nativeImages: ImageContent[] | undefined,
): Promise<void> {
	const originalTransform = session.agent.transformContext;
	session.agent.transformContext = async (messages, signal) => {
		const transformed = originalTransform
			? await originalTransform(messages, signal)
			: messages;
		return withoutHistoryImageBlocks(transformed);
	};
	try {
		await session.prompt(prompt, nativeImages?.length ? { images: nativeImages } : undefined);
	} finally {
		session.agent.transformContext = originalTransform;
	}
}

export function isNativeImagePayloadError(message: string | undefined): boolean {
	if (!message) return false;
	const normalized = message.toLowerCase();
	// Text-only deployments that answer image requests with a plain
	// "model only support(s) text input" 400 — no image keyword at all.
	if (/only supports? text( |-)?input/.test(normalized)) return true;
	const mentionsImagePayload = /image_url|image message|image input|image content|vision/.test(normalized);
	const rejectsPayload = /unknown variant|expected [`'"]?text|unsupported|not support|does not support|invalid|malformed|decode failed|too large/.test(normalized);
	return mentionsImagePayload && rejectsPayload;
}

export function isNativeImageCapabilityError(message: string | undefined): boolean {
	if (!message) return false;
	const normalized = message.toLowerCase();
	if (/only supports? text( |-)?input/.test(normalized)) return true;
	if (/unknown variant.{0,80}image_url|image_url.{0,80}unknown variant/.test(normalized)) return true;
	if (/expected [`'"]?text.{0,80}(?:image|vision)|(?:image|vision).{0,80}expected [`'"]?text/.test(normalized)) {
		return true;
	}
	return /(?:image|vision).{0,80}(?:unsupported|not support|does not support)|(?:unsupported|not support|does not support).{0,80}(?:image|vision)/.test(normalized) &&
		!/format|mime|base64|decode|dimension|resolution|too large|file size/.test(normalized);
}

/**
 * HTTP 413-style rejections. Reverse proxies (e.g. nginx in front of a
 * provider) answer an oversized base64 image request with a bare
 * "413 Request Entity Too Large" page that never mentions images, so
 * isNativeImagePayloadError cannot catch it. Only treat this as an image
 * payload error when the turn actually carried native images.
 */
export function isOversizedPayloadError(message: string | undefined): boolean {
	if (!message) return false;
	return /^\s*413\b|\brequest entity too large\b|\bpayload too large\b|\bcontent too large\b/i.test(message);
}

function eventErrorMessage(event: AgentSessionEvent): string | undefined {
	if (event.type === "message_update" && event.assistantMessageEvent.type === "error") {
		return event.assistantMessageEvent.error.errorMessage;
	}
	if (
		event.type === "message_end" &&
		event.message.role === "assistant" &&
		event.message.stopReason === "error"
	) {
		return event.message.errorMessage;
	}
	return undefined;
}

function lastAssistantError(session: AgentSession): string | undefined {
	for (let index = session.messages.length - 1; index >= 0; index--) {
		const message = session.messages[index];
		if (message.role !== "assistant") continue;
		return message.stopReason === "error" ? message.errorMessage : undefined;
	}
	return undefined;
}

function restoreSessionBeforeFailedPrompt(session: AgentSession, previousLeafId: string | null): void {
	if (previousLeafId) {
		session.sessionManager.branch(previousLeafId);
	} else {
		session.sessionManager.resetLeaf();
	}
	// pi ≥0.87: SessionManager is canonical for provider context — assigning
	// session.agent.state.messages no longer has any effect. refreshContext()
	// rebuilds agent state from the session manager after branch navigation.
	session.refreshContext();
}

/**
 * Callbacks for the tiered native-image retry. `onRetry` fires before the
 * history-trimming retry (the turn keeps its images, so it is NOT a fallback
 * to OCR); `onFallback` fires before the final OCR-friendly retry.
 */
export interface NativeImageRetryCallbacks {
	onRetry?: () => void;
	onFallback: (errorMessage: string) => void;
}

/**
 * Run a prompt with native images, degrading gracefully when the
 * model/provider cannot accept them:
 *
 *  1. Native attempt (current turn's images + full history).
 *  2. On an oversized-body rejection (413) with images anywhere in the
 *     context: retry with history image blocks stripped but the current
 *     turn's images kept. History images are re-sent with every request, so
 *     they are what 413s follow-up turns even when the current turn is
 *     small or carries no image at all.
 *  3. On a payload rejection (or a second 413): restore the session and
 *     retry with all image blocks stripped.
 */
async function promptWithNativeImageFallback(
	session: AgentSession,
	prompt: string,
	nativeImages: ImageContent[] | undefined,
	callbacks: NativeImageRetryCallbacks,
): Promise<void> {
	const allowsNativeImages = modelAllowsNativeImages(session);
	if (!allowsNativeImages) {
		await promptWithoutNativeImages(session, prompt);
		return;
	}

	const previousLeafId = session.sessionManager.getLeafId();
	let thrownError: unknown;
	try {
		await session.prompt(prompt, nativeImages ? { images: nativeImages } : undefined);
	} catch (error) {
		thrownError = error;
	}
	let errorMessage = thrownError instanceof Error
		? thrownError.message
		: lastAssistantError(session);

	// Tier 2: oversized body with images in history — trim history images and
	// retry while keeping the current turn's images.
	if (
		errorMessage &&
		isOversizedPayloadError(errorMessage) &&
		hasHistoryImageBlocks(session.messages)
	) {
		logger.warn(
			{
				provider: session.model?.provider,
				model: session.model?.id,
				errorMessage,
			},
			"request body too large; retrying the turn with history images stripped from context",
		);
		restoreSessionBeforeFailedPrompt(session, previousLeafId);
		callbacks.onRetry?.();
		thrownError = undefined;
		try {
			await promptWithTrimmedHistoryImages(session, prompt, nativeImages);
		} catch (error) {
			thrownError = error;
		}
		errorMessage = thrownError instanceof Error
			? thrownError.message
			: lastAssistantError(session);
		if (!errorMessage) return;
	}

	const contextHasImages = Boolean(nativeImages?.length) || hasHistoryImageBlocks(session.messages);
	const payloadRejected = isNativeImagePayloadError(errorMessage) ||
		(contextHasImages && isOversizedPayloadError(errorMessage));
	if (!payloadRejected) {
		if (thrownError) throw thrownError;
		return;
	}

	if (isNativeImageCapabilityError(errorMessage)) {
		rememberNativeImageRejection(session);
	}
	logger.warn(
		{
			provider: session.model?.provider,
			model: session.model?.id,
			errorMessage,
		},
		"provider rejected native image payload; retrying the turn with workspace OCR fallback",
	);
	restoreSessionBeforeFailedPrompt(session, previousLeafId);
	callbacks.onFallback(errorMessage ?? "Provider rejected the native image payload.");
	await promptWithoutNativeImages(session, prompt);
}

/**
 * Abort the currently running agent prompt, releasing the enqueue queue.
 * Safe to call even when no prompt is running.
 */
export async function abortCurrentPrompt(): Promise<void> {
	if (!_runtime) return;
	try {
		await _runtime.session.abort();
	} catch (err) {
		logger.warn({ err }, "abort prompt failed (session may already be idle)");
		// ignore — session may already be idle
	}
}

/** Abort only when the caller owns the prompt currently executing in the PI runtime. */
export async function abortPromptForTurnToken(token: string): Promise<boolean> {
	if (!token || _activePromptToken !== token) return false;
	await abortCurrentPrompt();
	return true;
}

/**
 * Abort the active prompt only when it belongs to the given session and no
 * turn-token-owned prompt (a normal chat turn) is running. Manual job runs
 * execute without a lifecycle token, so _activePromptToken is null while a
 * job streams; a queued/running chat turn owns a token and must not be hit.
 */
export async function abortJobPromptInSession(sessionPath: string): Promise<boolean> {
	if (_activePromptToken !== null) return false;
	const session = getSession();
	const activeFile = session.sessionFile;
	if (!activeFile || basename(activeFile) !== basename(sessionPath)) return false;
	await abortCurrentPrompt();
	return true;
}

/**
 * Return current runtime session id.
 */
export function getCurrentSessionId(): string {
	// Read-only routes run before Agent initialization; no runtime means no active session.
	const sessionFile = getSessionIfInitialized()?.sessionFile;
	return sessionFile ? basename(sessionFile) : "";
}

/**
 * Return all configured models known to the active runtime.
 */
export function getAvailableModels(): Model<any>[] {
	if (!_runtime) return [];
	const registry = registryOf(_runtime.session);
	// Fire-and-forget: refresh() is async since pi 0.80.8; getAvailable()
	// returns the current snapshot synchronously, refreshed list lands on the
	// next read.
	void registry.refresh();
	return registry.getAvailable();
}

/**
 * Switch the active runtime model and persist it as the default PI model.
 * Intentionally bypasses the enqueue queue so it can execute immediately
 * even while a prompt is streaming, avoiding UI lockup.
 */
export async function switchModel(provider: string, modelId: string): Promise<void> {
	if (!_runtime) throw new Error("Session not initialized. Call initSession() first.");
	const registry = registryOf(_runtime.session);
	await registry.refresh();
	const model = registry.find(provider, modelId);
	if (!model) {
		logger.error({ provider, modelId }, "Model not found in registry");
		throw new Error(`Model ${provider}/${modelId} not found`);
	}
	await _runtime.session.setModel(model);
	const preference = _configHolder?.current.providers[provider]?.models.find(m => m.id === modelId);
	if (preference?.reasoning && preference.thinkingLevel !== undefined) _runtime.session.setThinkingLevel(preference.thinkingLevel);
	logger.info({ provider, modelId }, "Model switched");
}

/**
 * Infer the likely channel for the current session by scanning recent user messages.
 * This is a best-effort hint used by background jobs when channel is omitted.
 */
export function getCurrentSessionChannelHint(): RuntimeChannelHint {
	const entries = getSession().sessionManager.getBranch();
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type !== "message") continue;
		const message = entry.message;
		if (message.role !== "user") continue;
		const asText = JSON.stringify(message).toLowerCase();
		// Check dispatcher channel tag first (most reliable)
		if (asText.includes("[消息来源渠道: feishu]")) return "feishu";
		if (asText.includes("[消息来源渠道: wechat]")) return "wechat";
		if (asText.includes("[消息来源渠道: qq]")) return "qq";
		if (asText.includes("[消息来源渠道: web]")) return "web";
		// Legacy heuristics
		if (asText.includes("附件已下载到")) return "feishu";
		if (asText.includes("\"source\":\"web\"") || asText.includes("\"channel\":\"web\"")) return "web";
	}
	return "unknown";
}

/**
 * Append a scheduler/background notification as an assistant message without
 * invoking the LLM. This keeps reminders authored by the assistant side in the
 * visible session history instead of creating a fake user prompt.
 */
export function appendAssistantNotification(text: string): void {
	const session = getSession();
	const message: AssistantMessage = {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "inno-background",
		provider: "inno",
		model: "scheduler",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				total: 0,
			},
		},
		stopReason: "stop",
		timestamp: Date.now(),
	};
	session.sessionManager.appendMessage(message);
}

/**
 * Append a background notification to a specific persisted session. The
 * session switch and append share one queue slot so a concurrent chat turn
 * cannot switch the singleton runtime between those two operations.
 */
export function appendAssistantNotificationInSession(sessionPath: string, text: string): Promise<void> {
	return enqueue(async () => {
		assertSessionFileUsable(sessionPath);
		await switchToSession(sessionPath);
		appendAssistantNotification(text);
	});
}

/**
 * Persist an interrupted first turn so it isn't lost from the sidebar.
 *
 * The PI SDK persists lazily: `SessionManager` writes NOTHING to disk (not even
 * the session header + user message) until an assistant message exists in the
 * entries. So if the user sends the very first prompt in a brand-new session
 * and then aborts before any assistant content is committed, the file stays
 * header-only / 0-byte and the conversation effectively vanishes (no preview,
 * no recoverable history — and on a fresh workspace it can't be reopened).
 *
 * To make an interrupted first turn recoverable, append a minimal placeholder
 * assistant message when the latest in-memory entry is an unanswered user turn.
 * That forces the SDK to flush the header + user message + this placeholder to
 * disk, so the session shows up in the sidebar with its real first prompt as
 * the preview and can be reopened.
 *
 * Guarded by `expectedSessionId` so a late abort can't write into a session the
 * runtime has since switched away from. Best-effort and never throws.
 */
export function persistPendingUserTurn(expectedSessionId?: string): boolean {
	if (!_runtime) return false;
	try {
		const session = getSession();
		const sessionFile = session.sessionFile;
		const currentId = sessionFile ? basename(sessionFile) : "";
		if (!currentId) return false;
		if (expectedSessionId && expectedSessionId !== currentId) return false;
		// A deleted/tombstoned session must not be flushed back to disk by a late
		// finalizer. The runtime may still be bound to it when deletion was
		// refused or aborted; the tombstone is the last line of defence.
		if (sessionLifecycle.isBlocked(currentId)) return false;

		const manager = session.sessionManager;
		const entries = manager.getEntries();
		// Only act when the turn was never answered: the last message entry is a
		// user message. If an assistant message already exists the SDK has (or
		// will) flush normally, so there is nothing to rescue.
		let lastMessageRole: string | undefined;
		for (const entry of entries) {
			if (entry.type !== "message") continue;
			const role = (entry as { message?: { role?: string } }).message?.role;
			lastMessageRole = role;
		}
		if (lastMessageRole !== "user") return false;

		const placeholder: AssistantMessage = {
			role: "assistant",
			content: [{ type: "text", text: "[已中断,未完成回复]" }],
			api: "inno-background",
			provider: "inno",
			model: "interrupted",
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "aborted",
			timestamp: Date.now(),
		};
		manager.appendMessage(placeholder);
		return true;
	} catch (err) {
		logger.warn({ err }, "persistPendingUserTurn failed (best-effort)");
		// best-effort — never let a persistence hiccup break the abort path
		return false;
	}
}

/** Persist a queued turn that was cancelled before Session.prompt() received it. */
export function persistCancelledQueuedTurn(prompt: string, expectedSessionId: string, images?: ImageContent[]): boolean {
	try {
		const session = getSession();
		if (!session.sessionFile || basename(session.sessionFile) !== expectedSessionId) return false;
		const user: UserMessage = {
			role: "user",
			content: [{ type: "text", text: prompt }, ...(images ?? [])],
			timestamp: Date.now(),
		};
		session.sessionManager.appendMessage(user);
		return persistPendingUserTurn(expectedSessionId);
	} catch (err) {
		logger.warn({ err, expectedSessionId }, "persistCancelledQueuedTurn failed");
		return false;
	}
}

/**
 * Reload skills/extensions/resources for the active server session.
 */
export async function reloadResources(): Promise<void> {
	if (!_runtime) throw new Error("Session not initialized. Call initSession() first.");
	await enqueue(async () => {
		await _runtime!.session.reload();
	});
}

/**
 * Switch active runtime to a persisted session file path.
 * NOTE: We intentionally do NOT abort the current prompt here — switching
 * sessions is a UI-level navigation action. The backend task continues
 * running and the client can reconnect to its event stream later.
 */
export async function switchSessionFile(sessionPath: string, opts?: QueueTaskOptions): Promise<void> {
	if (!_runtime) throw new Error("Session not initialized. Call initSession() first.");
	await enqueue(async () => {
		assertSessionFileUsable(sessionPath);
		await switchToSession(sessionPath);
	}, opts);
}

export interface BranchSessionOptions extends QueueTaskOptions {
	/**
	 * Runs inside the queue slot, after the session was switched in and the
	 * entry validated, immediately before the tree is mutated. The route uses
	 * this to check B2 under its writer lock: a throwing callback aborts the
	 * branch with the tree untouched, and no B2 writer can land in between.
	 */
	beforeBranch?: () => void | Promise<void>;
}

/**
 * Move a persisted session to the entry immediately before a user message.
 * PI sessions are append-only trees, so the abandoned answer remains available
 * in the JSONL audit trail but leaves the active branch and model context. A
 * custom marker persists the new leaf before the replacement prompt arrives.
 */
export async function branchSessionBeforeUserMessage(
	sessionPath: string,
	entryId: string,
	opts?: BranchSessionOptions,
): Promise<{ replacedEntryId: string; branchMarkerId: string }> {
	if (!_runtime) throw new Error("Session not initialized. Call initSession() first.");
	return enqueue(async () => {
		assertSessionFileUsable(sessionPath);
		await switchToSession(sessionPath);
		const session = getSession();
		const manager = session.sessionManager;
		const entry = manager.getEntry(entryId);
		if (!entry) throw new SessionEditError("entry_not_found", "Message entry not found");
		if (entry.type !== "message" || entry.message.role !== "user") {
			throw new SessionEditError("not_user_message", "Only user messages can be edited");
		}
		if (!manager.getBranch().some((candidate) => candidate.id === entryId)) {
			throw new SessionEditError("not_active_branch", "Message is not on the active conversation branch");
		}

		await opts?.beforeBranch?.();

		if (entry.parentId) manager.branch(entry.parentId);
		else manager.resetLeaf();
		const branchMarkerId = manager.appendCustomEntry("inno_edit_branch", {
			replacedEntryId: entryId,
			editedAt: new Date().toISOString(),
		});
		// pi ≥0.87: rebuild agent state from the session manager instead of
		// assigning agent.state.messages (which is no longer observed).
		session.refreshContext();
		return { replacedEntryId: entryId, branchMarkerId };
	}, opts);
}

/**
 * Force-reapply the workspace cwd for the given session.
 * Use after binding/rebinding a session to a different workspace, so the
 * agent's tools pick up the new cwd on the next prompt without a full
 * session-path change.
 */
export async function applyWorkspaceCwd(sessionPath: string, opts?: QueueTaskOptions & { onlyIfCurrent?: boolean }): Promise<void> {
	if (!_runtime) return;
	await enqueue(async () => {
		// Creation cleanup can arrive after a newer navigation has claimed the
		// queue. Finish its binding metadata without reactivating that old session.
		const current = _runtime?.session.sessionFile;
		if (opts?.onlyIfCurrent && (!current || resolve(current) !== resolve(sessionPath))) return;
		// The session may have been deleted while this stayed queued; never bind
		// the runtime to a path that no longer exists.
		if (sessionLifecycle.isBlocked(basename(sessionPath)) || !existsSync(sessionPath)) return;
		await switchToSession(sessionPath, { force: true });
	}, opts);
}

/**
 * Create and switch to a new session.
 * NOTE: We intentionally do NOT abort the current prompt here — the backend
 * task for the previous session continues running in the background.
 * The client can reconnect to its event stream when switching back.
 */
export async function createNewSession(opts?: QueueTaskOptions): Promise<string> {
	if (!_runtime) throw new Error("Session not initialized. Call initSession() first.");
	return enqueue(() => createNewSessionInSlot(), opts);
}

/**
 * The body of `createNewSession`, run inside a queue slot the caller already
 * owns. E4.7-R2 reuses it so a blank replacement session can be created in the
 * same Agent-queue operation that deletes the last conversation.
 *
 * Exported for the DELETE route only: calling it outside a queue slot would
 * let a concurrent prompt observe the runtime mid-replacement.
 */
export async function createNewSessionInQueueSlot(): Promise<string> {
	return createNewSessionInSlot();
}

async function createNewSessionInSlot(): Promise<string> {
	await _runtime!.newSession();
	const sessionId = getCurrentSessionId();
	// PI SDK creates session files lazily (on first assistant message).
	// Touch the file now so existsSync checks pass immediately.
	const sessionFile = getSession().sessionFile;
	if (sessionFile && !existsSync(sessionFile)) {
		writeFileSync(sessionFile, "", "utf-8");
	}
	// New session inherits the runtime's default cwd. Workspace binding
	// (if any) will be applied via applyWorkspaceCwd from the server once
	// the registry mapping is in place.
	_currentCwd = _workspaceDir;
	return sessionId;
}

/** Token (turnId) of the prompt currently occupying the shared queue, if any. */
export function getActivePromptToken(): string | null {
	return _activePromptToken;
}

export interface SessionReplacementTarget {
	id: string;
	path: string;
	/**
	 * Legacy per-target re-check used by `replaceActiveSessionAndRemove`.
	 * New callers use `SessionDeletionPlan.validateReplacement`, which runs both
	 * before and after the asynchronous SDK switch.
	 */
	validate?: () => void;
}

/**
 * Everything the delete route needs to decide *inside* the Agent queue slot.
 *
 * Selection must not happen before enqueueing: an `activate(A)` task may run
 * first, turning a "non-active delete" into an active one, and a candidate B
 * may be archived/deleted while the SDK switch is awaiting.
 */
export interface SessionDeletionPlan {
	/**
	 * E4.7-R2a: may be async because eligibility needs authoritative state the
	 * file scan cannot see (a candidate's parent course may be archived). It
	 * still runs inside the queue slot, so the answer is taken at execution time.
	 */
	selectReplacement: () => SessionReplacementTarget | null | Promise<SessionReplacementTarget | null>;
	/** Throws `SessionUnavailableError` when B is no longer eligible. */
	validateReplacement: (replacement: SessionReplacementTarget) => void | Promise<void>;
	/**
	 * E4.7-R2: create a blank successor when no existing conversation can take
	 * over. Only set when the learner explicitly confirmed deleting the last
	 * conversation (`createReplacement=true`); the server must never create a
	 * hidden replacement on its own. It runs inside this queue slot so creation,
	 * the runtime switch and the unlink of A are one Agent operation, and the
	 * returned target is verified against the runtime before A is removed.
	 */
	createReplacement?: () => Promise<SessionReplacementTarget>;
}

export interface SessionDeletionOutcome {
	/** True when the runtime was bound to the deleted session and handed to B. */
	tookOver: boolean;
	/** Bound runtime id when `tookOver`; null for a non-active file delete. */
	newActiveId: string | null;
	/**
	 * E4.7-R2: `newActiveId` is a blank session created here, not an existing
	 * conversation. The route uses it to report `replacedWith: "created"`.
	 */
	createdReplacement?: boolean;
}

/**
 * E4.7-R2: drop a blank session file left behind by a failed replacement
 * attempt. Only a zero-byte file that is not the original session qualifies —
 * anything with content is somebody's conversation and is left alone. Best
 * effort: an orphaned empty file is invisible in the sidebar and harmless.
 */
function discardFailedBlankSession(originalId: string): void {
	const sessionFile = _runtime?.session.sessionFile;
	if (!sessionFile) return;
	if (basename(sessionFile) === originalId) return;
	try {
		if (statSync(sessionFile).size === 0) rmSync(sessionFile, { force: true });
	} catch {
		// The SDK may not have created the file at all.
	}
}

/** Put the runtime back on A after a replacement was rejected mid-switch. */
async function restoreRuntimeBinding(sessionPath: string): Promise<void> {
	if (!existsSync(sessionPath)) return;
	try {
		await switchToSession(sessionPath);
	} catch (err) {
		logger.warn({ err, sessionPath }, "session delete: failed to restore runtime after rejected replacement");
	}
}

/**
 * Unified file-deletion primitive for D3/D4.
 *
 * The HTTP route used to decide "active vs non-active" before enqueueing and
 * unlink a non-active file directly. That snapshot is stale by the time the
 * shared queue is free: an `activate(A)` queued in between, or a paused
 * `switchSession(A)`, can make A the runtime session. Removing its file then
 * leaves the runtime bound to a path the next write recreates.
 *
 * This primitive decides at execution time:
 * - runtime on A: select B, validate, switch, verify, validate again (B may
 *   have been archived/deleted while the switch awaited), then unlink A;
 * - runtime elsewhere: unlink A without touching the binding.
 *
 * All file deletion, active or not, therefore shares the Agent queue with
 * `switchSession` and prompts. The caller still owns the deletion lease; B's
 * own lease is visible here and rejects the takeover.
 */
export async function deleteSessionFileInQueue(
	sessionId: string,
	sessionPath: string,
	plan: SessionDeletionPlan,
	opts?: QueueTaskOptions,
): Promise<SessionDeletionOutcome> {
	return enqueue(async () => {
		// DELETE does not require Agent initialization. Without a runtime there
		// is no binding (and no pending switch) to protect, so the unlink is
		// safe; the task still runs on the shared queue in case init completed
		// while it waited.
		if (!_runtime) {
			rmSync(sessionPath, { force: true });
			return { tookOver: false, newActiveId: null };
		}
		if (getCurrentSessionId() !== sessionId) {
			rmSync(sessionPath, { force: true });
			return { tookOver: false, newActiveId: null };
		}

		// E4.7-R2: no existing conversation is eligible. Only an explicit
		// `createReplacement` may produce a successor; otherwise the old D4
		// refusal stands and nothing is created behind the learner's back.
		const existing = await plan.selectReplacement();
		let replacement = existing;
		if (!replacement) {
			if (!plan.createReplacement) throw new NoReplacementSessionError(sessionId);
			try {
				replacement = await plan.createReplacement();
			} catch (err) {
				// The SDK may have replaced its session object before failing; put
				// the runtime back on A so a failed create never strands the learner
				// on a half-created session, and remove the empty file it left.
				discardFailedBlankSession(sessionId);
				await restoreRuntimeBinding(sessionPath);
				throw new ReplacementCreationError(sessionId, err);
			}
			// The blank session is already the runtime session. Anything other than
			// an actual switch to it means creation did not take effect.
			if (getCurrentSessionId() !== replacement.id) {
				discardFailedBlankSession(sessionId);
				await restoreRuntimeBinding(sessionPath);
				throw new ReplacementCreationError(
					sessionId,
					undefined,
					`Replacement session was not bound: expected ${replacement.id}, bound ${getCurrentSessionId()}`,
				);
			}
			// Creation is not a "takeover" of an existing conversation; the route
			// still learns the bound id and records its channel/workspace binding.
			assertSessionFileUsable(replacement.path);
			rmSync(sessionPath, { force: true });
			return { tookOver: true, newActiveId: replacement.id, createdReplacement: true };
		}
		assertSessionFileUsable(replacement.path);
		await plan.validateReplacement(replacement);

		try {
			await switchToSession(replacement.path);
		} catch (err) {
			await restoreRuntimeBinding(sessionPath);
			throw err;
		}
		if (getCurrentSessionId() !== replacement.id) {
			// Never remove A on the strength of a switch we could not verify.
			await restoreRuntimeBinding(sessionPath);
			throw new Error(`Session switch verification failed: expected ${replacement.id}, bound ${getCurrentSessionId()}`);
		}

		// A concurrent archive/delete can invalidate B during the await. Deleting
		// A now would leave the runtime on a conversation that is no longer a
		// legal target; restore A and fail instead.
		try {
			assertSessionFileUsable(replacement.path);
			await plan.validateReplacement(replacement);
		} catch (err) {
			await restoreRuntimeBinding(sessionPath);
			throw err;
		}

		rmSync(sessionPath, { force: true });
		return { tookOver: true, newActiveId: replacement.id };
	}, opts);
}

/**
 * @deprecated Use `deleteSessionFileInQueue` so the active/non-active decision
 * happens inside the queue. Kept for callers that already chose a fixed B.
 */
export async function replaceActiveSessionAndRemove(
	activeId: string,
	activePath: string,
	replacement: SessionReplacementTarget,
	opts?: QueueTaskOptions,
): Promise<{ newActiveId: string | null }> {
	const result = await deleteSessionFileInQueue(activeId, activePath, {
		selectReplacement: () => replacement,
		validateReplacement: (target) => target.validate?.(),
	}, opts);
	return { newActiveId: result.newActiveId };
}

/**
 * Return currently loaded PI skills and diagnostics.
 */
export function getLoadedSkills() {
	if (!_runtime) return { skills: [], diagnostics: [] };
	return _runtime.services.resourceLoader.getSkills();
}

/**
 * Run a prompt through the session and collect the full text response.
 * Optionally pass images (base64 encoded) for multimodal input.
 * to the model natively (text-only model or provider rejection).
 */
export async function runPrompt(
	prompt: string,
	images?: ImageContent[],
	attachmentContext?: string,
): Promise<string> {
	// See expandInnoSlashCommand for why Inno commands can't ride
	// session.prompt()'s extension-command dispatch. The fallback twin must
	// be expanded too: text-only models run prompt, and the
	// routes always build it from the raw (unexpanded) text.
	prompt = expandInnoSlashCommand(prompt) ?? prompt;
	assertModelConfigured();
	const session = getSession();

	let output = "";
	let streamError: string | undefined;
	const promptStartTime = Date.now();

	// Observability: agent lifecycle + tool-call details
	const promptObserver = createPromptObserver({ promptStartTime });
	const obsUnsub = session.subscribe(promptObserver);

	const unsubscribe = session.subscribe((event) => {
		notifyPromptEvent(event);
		if (event.type === "message_update") {
			const ev = event.assistantMessageEvent;
			if (ev.type === "text_delta") {
				output += ev.delta;
			} else if (ev.type === "error") {
				streamError = ev.error.errorMessage || `LLM API error (stopReason: ${ev.error.stopReason})`;
				logger.error({ errorMessage: streamError, stopReason: ev.error.stopReason, elapsedMs: Date.now() - promptStartTime }, "LLM API stream error in runPrompt");
			}
		} else if (event.type === "message_end") {
			const terminalError = eventErrorMessage(event);
			if (terminalError) streamError = terminalError;
		} else if (event.type === "auto_retry_start") {
			obsLogger.warn({
				event: "auto_retry_start",
				attempt: event.attempt,
				maxAttempts: event.maxAttempts,
				delayMs: event.delayMs,
				errorMessage: event.errorMessage,
				elapsedMs: Date.now() - promptStartTime,
			}, "LLM API call failed, auto-retrying...");
		} else if (event.type === "auto_retry_end") {
			if (event.success) {
				obsLogger.info({
					event: "auto_retry_end",
					success: true,
					attempt: event.attempt,
				}, "LLM API auto-retry succeeded");
			} else {
				obsLogger.error({
					event: "auto_retry_end",
					success: false,
					finalError: event.finalError,
					elapsedMs: Date.now() - promptStartTime,
				}, "LLM API auto-retry failed");
			}
		}
	});

	try {
		const nativeImages = nativeImagesForSession(session, images);
		const resetAttempt = () => {
			output = "";
			streamError = undefined;
		};
		await withAttachmentContext(session, attachmentContext, () =>
			promptWithNativeImageFallback(session, prompt, nativeImages, {
				onRetry: resetAttempt,
				onFallback: resetAttempt,
			}));
	} finally {
		unsubscribe();
		obsUnsub();
	}

	if (streamError) {
		throw new Error(streamError);
	}

	if (!output.trim()) {
		obsLogger.warn({ event: "empty_output", fn: "runPrompt" }, "runPrompt returned empty output — the model may have produced no text or an API error may have been swallowed");
	}

	return output.trim();
}

/**
 * Run a prompt with serialized access (only one prompt at a time).
 * All concurrent calls are queued and executed sequentially.
 */
export function runPromptSerialized(
	prompt: string,
	images?: ImageContent[],
	attachmentContext?: string,
): Promise<string> {
	return enqueue(() => runPrompt(prompt, images, attachmentContext));
}

/**
 * Atomically switch to a specific session file and run a prompt, all within
 * a single enqueue slot.  This prevents other queued operations from changing
 * the active session between the switch and the prompt execution.
 */
export function runPromptInSession(
	sessionPath: string,
	prompt: string,
	images?: ImageContent[],
	attachmentContext?: string,
	expectedBranchMarkerId?: string,
): Promise<string> {
	return enqueue(async () => {
		assertSessionFileUsable(sessionPath);
		await switchToSession(sessionPath);
		// Re-check the branch head in the slot that runs the prompt: the HTTP
		// handler's earlier check can be invalidated while this task waits.
		assertActiveBranchMarker(expectedBranchMarkerId);
		return runPrompt(prompt, images, attachmentContext);
	});
}

/**
 * Complete a small prompt through the current model without appending anything
 * to the active chat session. Useful for UI metadata such as session titles.
 *
 * IMPORTANT: this is a stateless side-channel completion and must NOT go through
 * the shared prompt/session `enqueue` queue. It makes its own network call that
 * `abortCurrentPrompt()` cannot cancel, so queueing it would let a slow/dead API
 * hold the queue and block `createNewSession` / `switchSessionFile` / chat — the
 * exact "new conversation hangs, sidebar won't load" lockup. We also hard-cap it
 * with an abortable timeout so it can never wait on the provider's long default.
 */
/**
 * Side-channel completion that reports *why* it produced nothing.
 *
 * `completePromptOnce` is best-effort metadata generation and collapses every
 * failure to `""`, which is fine for a title but unusable for C1: generating a
 * question must tell "agent not configured" from "timed out" from "empty
 * answer". Same discipline otherwise — own request, own abortable timeout,
 * never through the shared chat queue, never touching the conversation.
 */
/**
 * The model identity the live runtime would report right now, or `null` when no
 * usable runtime exists.
 *
 * Used to decide whether model knowledge may be used at all, *before* spending a
 * model call. The identity recorded on a question still comes from the call
 * itself, so a model switch mid-flight is recorded truthfully rather than
 * guessed here.
 */
export function currentModelIdentity(): LearningModelIdentity | null {
	const model = _runtime?.session.model;
	if (!model) return null;
	return {
		provider_id: String(model.provider ?? "unknown"),
		model_id: String(model.id ?? "unknown"),
		model_version: null,
		version_source: "unavailable",
	};
}

/**
 * Whether a side-channel completion could actually start a model request right
 * now: the runtime is up, a model is selected and credentials are present.
 *
 * Exposed separately so callers can check readiness *before* spending a durable
 * retry budget (a "not ready" reply must not consume an evaluation attempt).
 * The real call re-checks the same conditions inside `runSideChannelCompletion`,
 * so a race between this probe and the call degrades to a `not_ready` outcome,
 * never a wrong attribution.
 */
export async function isCompletionModelReady(): Promise<boolean> {
	if (!_runtime) return false;
	if (!isModelConfigured()) return false;
	const model = _runtime.session.model;
	if (!model) return false;
	const auth = await registryOf(_runtime.session).getApiKeyAndHeaders(model);
	return auth.ok && Boolean(auth.apiKey);
}

export async function runSideChannelCompletion(request: ModelCompletionRequest): Promise<ModelCompletionOutcome> {
	if (request.signal?.aborted) return { status: "aborted" };
	if (!_runtime) return { status: "not_ready", reason: "agent_not_initialized" };
	if (!isModelConfigured()) return { status: "not_ready", reason: "not_configured" };
	const session = _runtime.session;
	const model = session.model;
	if (!model) return { status: "not_ready", reason: "no_model" };

	// Snapshot the identity the instant the call is issued. The reply must be
	// attributed to the provider/model that actually served it, so a model
	// switch mid-flight cannot rewrite a historical question's provenance.
	const identity: LearningModelIdentity = {
		provider_id: String(model.provider ?? "unknown"),
		model_id: String(model.id ?? "unknown"),
		model_version: null,
		version_source: "unavailable",
	};

	const auth = await registryOf(session).getApiKeyAndHeaders(model);
	if (!auth.ok || !auth.apiKey) return { status: "not_ready", reason: "no_credentials" };

	const controller = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => { timedOut = true; controller.abort(); }, request.timeoutMs);
	// A caller-side abort (client gone) ends the same way as a timeout: no answer.
	const onParentAbort = () => controller.abort();
	request.signal?.addEventListener("abort", onParentAbort, { once: true });
	const startedAt = Date.now();
	try {
		const context = {
			messages: [{
				role: "user" as const,
				content: [{ type: "text" as const, text: request.prompt }],
				timestamp: Date.now(),
			}],
		};
		const baseOptions = {
			apiKey: auth.apiKey,
			headers: auth.headers,
			maxTokens: request.maxTokens,
			signal: controller.signal,
			timeoutMs: request.timeoutMs,
		};
		// Side-channel calls (scoring, question/plan generation) want structured
		// JSON, not deliberation. See `sideChannelThinking` for why the two
		// mechanisms are not interchangeable and why a Qwen model on DashScope
		// needs the raw `enable_thinking: false` parameter.
		const thinking = sideChannelThinking(model, request.disableThinking);
		const response = thinking.useSimple
			? await completeSimple(model, context, { ...baseOptions, reasoning: undefined })
			: await complete(model, context, {
				...baseOptions,
				...(thinking.samplingParams ? { samplingParams: thinking.samplingParams } : {}),
			});
		// E5.2-B3-P4-R2 (P04): usage is reported for every terminal outcome, not
		// only for a usable reply. A truncated or failed call is billable too, and
		// leaving it out made the acceptance ledger unable to bound the spend.
		// Counts only — never the prompt, the reply or anything identifying content.
		const logSideChannelUsage = (stopReason: string) => {
			obsLogger.info({
				event: "side_channel_usage",
				provider: identity.provider_id,
				model: identity.model_id,
				stopReason,
				maxTokens: request.maxTokens,
				inputTokens: response.usage?.input ?? null,
				outputTokens: response.usage?.output ?? null,
				totalTokens: response.usage?.totalTokens ?? null,
				cacheReadTokens: response.usage?.cacheRead ?? null,
				elapsedMs: Date.now() - startedAt,
			});
		};
		if (response.stopReason === "error") {
			// Keep the provider's reason (never credentials or the prompt) so a
			// failed side channel is diagnosable from the server log.
			logSideChannelUsage(response.stopReason);
			logger.warn({
				provider: identity.provider_id,
				model: identity.model_id,
				message: response.errorMessage ?? "model call failed",
			}, "side-channel completion returned an error");
			return { status: "error", message: response.errorMessage ?? "model call failed" };
		}
		// A truncated reply (hit maxTokens, stopReason "length") is not a valid
		// question: half a JSON object would fail parsing, and silently trimming
		// it into a "usable" answer hides the truncation. Same for an aborted
		// reply that still managed to stream partial content.
		if (response.stopReason === "length") {
			// E4.6d: a truncation used to return here silently, so a failed
			// side-channel call left no trace in the server log and could not be
			// told apart from a provider outage. Log it like the error branch —
			// counts and stop reason only, never the prompt or the partial reply.
			logSideChannelUsage(response.stopReason);
			logger.warn({
				provider: identity.provider_id,
				model: identity.model_id,
				stopReason: response.stopReason,
				maxTokens: request.maxTokens,
				elapsedMs: Date.now() - startedAt,
			}, "side-channel completion hit the token limit and was truncated");
			return { status: "truncated", message: "模型回复被截断（达到长度上限），请重试。" };
		}
		if (response.stopReason === "aborted") {
			// 调用方中止的请求同样已经产生用量，不能因为不是“正常完成”就丢弃。
			logSideChannelUsage(response.stopReason);
			return { status: "aborted" };
		}
		const text = response.content
			.filter((item): item is { type: "text"; text: string } => item.type === "text")
			.map((item) => item.text)
			.join("\n")
			.trim();
		if (!text) {
			logSideChannelUsage(response.stopReason);
			return { status: "empty" };
		}
		logSideChannelUsage(response.stopReason);
		return { status: "ok", text, model: identity };
	} catch (err) {
		if (timedOut || controller.signal.aborted) return { status: "timeout" };
		logger.warn({ err, elapsedMs: Date.now() - startedAt }, "side-channel completion failed");
		return { status: "error", message: err instanceof Error ? err.message : String(err) };
	} finally {
		clearTimeout(timer);
		request.signal?.removeEventListener("abort", onParentAbort);
	}
}

export async function completePromptOnce(prompt: string, maxTokens = 64, timeoutMs = 20_000): Promise<string> {
	if (!_runtime) return "";
	const session = _runtime.session;
	const model = session.model;
	if (!model) return "";

	const auth = await registryOf(session).getApiKeyAndHeaders(model);
	if (!auth.ok || !auth.apiKey) return "";

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const promptStartTime = Date.now();
	try {
		const response = await complete(
			model,
			{
				messages: [
					{
						role: "user" as const,
						content: [{ type: "text" as const, text: prompt }],
						timestamp: Date.now(),
					},
				],
			},
			{
				apiKey: auth.apiKey,
				headers: auth.headers,
				maxTokens,
				signal: controller.signal,
				timeoutMs,
			},
		);

		if (response.stopReason === "error") {
			logger.warn({ errorMessage: response.errorMessage, stopReason: response.stopReason }, "completePromptOnce received error stopReason");
			return "";
		}
		return response.content
			.filter((item): item is { type: "text"; text: string } => item.type === "text")
			.map((item) => item.text)
			.join("\n")
			.trim();
	} catch (err) {
		// best-effort metadata generation — timeout/abort/network errors are non-fatal
		logger.warn({ err, elapsedMs: Date.now() - promptStartTime }, "completePromptOnce failed (non-fatal)");
		return "";
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Answer a "btw" side question without touching the active chat session.
 *
 * Same side-channel discipline as completePromptOnce (own network call, own
 * abortable timeout, NEVER through the shared `enqueue` queue — the whole
 * point of btw is that it works while the main turn is streaming), but the
 * request carries a read-only digest of the recent conversation plus the
 * follow-up thread, so the answer is grounded in what the learner is looking
 * at. Tool-less by design: fast, safe, and never mutates the workspace.
 *
 * Returns "" on any failure (best-effort; the route maps that to a 502).
 */
export async function completeSideQuestion(input: {
	contextDigest: string;
	thread: Array<{ question: string; answer: string }>;
	question: string;
	maxTokens?: number;
	timeoutMs?: number;
	signal?: AbortSignal;
}): Promise<string> {
	if (!_runtime) return "";
	if (input.signal?.aborted) return "";
	const session = _runtime.session;
	const model = session.model;
	if (!model) return "";

	const auth = await registryOf(session).getApiKeyAndHeaders(model);
	if (!auth.ok || !auth.apiKey) return "";

	const timeoutMs = input.timeoutMs ?? 60_000;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const abortFromCaller = () => controller.abort(input.signal?.reason);
	input.signal?.addEventListener("abort", abortFromCaller, { once: true });
	if (input.signal?.aborted) controller.abort(input.signal.reason);
	const promptStartTime = Date.now();
	try {
		const messages: Array<UserMessage | AssistantMessage> = [];
		if (input.contextDigest) {
			messages.push({
				role: "user" as const,
				content: [{ type: "text" as const, text: input.contextDigest }],
				timestamp: Date.now(),
			});
		}
		for (const exchange of input.thread) {
			messages.push(
				{ role: "user" as const, content: [{ type: "text" as const, text: exchange.question }], timestamp: Date.now() },
				{
					role: "assistant" as const,
					content: [{ type: "text" as const, text: exchange.answer }],
					api: model.api,
					provider: model.provider,
					model: model.id,
					usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, totalTokens: 0 },
					stopReason: "stop" as const,
					timestamp: Date.now(),
				} as AssistantMessage,
			);
		}
		messages.push({
			role: "user" as const,
			content: [{ type: "text" as const, text: input.question }],
			timestamp: Date.now(),
		});

		const response = await complete(
			model,
			{
				systemPrompt: [
					"你是学习对话的“旁注问答”通道。学生正在主线学习对话中,临时向你提了一个顺带的问题。",
					"规则:基于提供的对话片段回答;简洁直接,不要把回答扩展成一节新课;不要声称自己查阅了资料或运行了程序(你没有工具);",
					"如果问题与对话片段无关,直接回答问题本身即可;如果片段缺失或不足,明说“主对话里还没有相关信息”。",
					"用中文回答,除非学生用其他语言提问。",
				].join("\n"),
				messages,
			},
			{
				apiKey: auth.apiKey,
				headers: auth.headers,
				maxTokens: input.maxTokens ?? 2048,
				signal: controller.signal,
				timeoutMs,
			},
		);

		if (response.stopReason === "error" || response.stopReason === "aborted") {
			logger.warn({ errorMessage: response.errorMessage, stopReason: response.stopReason }, "completeSideQuestion received error stopReason");
			return "";
		}
		return response.content
			.filter((item): item is { type: "text"; text: string } => item.type === "text")
			.map((item) => item.text)
			.join("\n")
			.trim();
	} catch (err) {
		if (!controller.signal.aborted) {
			logger.warn({ err, elapsedMs: Date.now() - promptStartTime }, "completeSideQuestion failed (non-fatal)");
		}
		return "";
	} finally {
		clearTimeout(timer);
		input.signal?.removeEventListener("abort", abortFromCaller);
	}
}

/**
 * Callback type for streaming events from the AgentSession.
 */
export type StreamEventCallback = (event: AgentSessionEvent) => void;

/**
 * Run a prompt with streaming — forwards all AgentEvents via onEvent callback.
 * Serialized: only one prompt runs at a time.
 */
export function runPromptStreaming(
	prompt: string,
	onEvent: StreamEventCallback,
	images?: ImageContent[],
): Promise<string> {
	prompt = expandInnoSlashCommand(prompt) ?? prompt;
	return enqueue(async () => {
		assertModelConfigured();
		const session = getSession();
		let output = "";
		let streamError: string | undefined;
		const promptStartTime = Date.now();
		const nativeImages = nativeImagesForSession(session, images);
		let nativeAttemptRejected = false;
		let retryingWithoutNativeImages = false;

		// Observability: agent lifecycle + tool-call details
		const promptObserver = createPromptObserver({ promptStartTime });
		const obsUnsub = session.subscribe(promptObserver);

		const unsubscribe = session.subscribe((event) => {
			notifyPromptEvent(event);
			if (
				!retryingWithoutNativeImages &&
				isNativeImagePayloadError(eventErrorMessage(event))
			) {
				nativeAttemptRejected = true;
			}
			if (!nativeAttemptRejected || retryingWithoutNativeImages) {
				onEvent(event);
			}
			// The PI SDK converts provider failures into a terminal assistant
			// message (message_end, stopReason "error") instead of throwing —
			// capture it so the outcome reflects the failure. A rejected native
			// attempt also lands here but is cleared by the fallback callback.
			if (event.type === "message_end") {
				const terminalError = eventErrorMessage(event);
				if (terminalError) streamError = terminalError;
			}
			if (event.type === "message_update") {
				const ev = event.assistantMessageEvent;
				if (ev.type === "text_delta") {
					output += ev.delta;
				} else if (ev.type === "error") {
					streamError = ev.error.errorMessage || `LLM API error (stopReason: ${ev.error.stopReason})`;
					logger.error({ errorMessage: streamError, stopReason: ev.error.stopReason, elapsedMs: Date.now() - promptStartTime }, "LLM API stream error in runPromptStreaming");
				}
			} else if (event.type === "auto_retry_start") {
				obsLogger.warn({
					event: "auto_retry_start",
					attempt: event.attempt,
					maxAttempts: event.maxAttempts,
					delayMs: event.delayMs,
					errorMessage: event.errorMessage,
					elapsedMs: Date.now() - promptStartTime,
				}, "LLM API call failed, auto-retrying...");
			} else if (event.type === "auto_retry_end") {
				if (event.success) {
					obsLogger.info({
						event: "auto_retry_end",
						success: true,
						attempt: event.attempt,
					}, "LLM API auto-retry succeeded");
				} else {
					obsLogger.error({
						event: "auto_retry_end",
						success: false,
						finalError: event.finalError,
						elapsedMs: Date.now() - promptStartTime,
					}, "LLM API auto-retry failed");
				}
			}
		});
		try {
			await promptWithNativeImageFallback(session, prompt, nativeImages, {
				onRetry: () => {
					nativeAttemptRejected = false;
					output = "";
					streamError = undefined;
				},
				onFallback: () => {
					retryingWithoutNativeImages = true;
					output = "";
					streamError = undefined;
				},
			});
		} finally {
			unsubscribe();
			obsUnsub();
		}

		if (streamError) {
			throw new Error(streamError);
		}

		if (!output.trim()) {
			obsLogger.warn({ event: "empty_output", fn: "runPromptStreaming" }, "runPromptStreaming returned empty output — the model may have produced no text or an API error may have been swallowed");
		}

		return output.trim();
	});
}

/**
 * Atomically switch to a session and run a streaming prompt in one enqueue slot.
 */
export function runPromptStreamingInSession(
	sessionPath: string,
	prompt: string,
	onEvent: StreamEventCallback,
	images?: ImageContent[],
	lifecycle?: PromptRunLifecycle,
	cwdOverride?: string,
	attachmentContext?: string,
	expectedBranchMarkerId?: string,
): Promise<string> {
	prompt = expandInnoSlashCommand(prompt) ?? prompt;
	return enqueue(async () => {
		let output = "";
		let streamError: string | undefined;
		let outcome: PromptRunOutcome = { type: "error", error: new Error("Prompt did not start") };
		try {
			assertModelConfigured();
			assertSessionFileUsable(sessionPath);
			await switchToSession(sessionPath, { cwdOverride });
			assertActiveBranchMarker(expectedBranchMarkerId);
			if (lifecycle?.shouldStart && !(await lifecycle.shouldStart())) {
				outcome = { type: "aborted", reason: "cancelled_before_start", fullText: "" };
			} else {
				_activePromptToken = lifecycle?.token ?? null;
				await lifecycle?.onStart?.();
				const session = getSession();
				const promptStartTime = Date.now();
				const nativeImages = nativeImagesForSession(session, images);
				let nativeAttemptRejected = false;
				let retryingWithoutNativeImages = false;
				const promptObserver = createPromptObserver({ promptStartTime });
				const obsUnsub = session.subscribe(promptObserver);
				const unsubscribe = session.subscribe((event) => {
					notifyPromptEvent(event);
					if (
						!retryingWithoutNativeImages &&
						isNativeImagePayloadError(eventErrorMessage(event))
					) {
						nativeAttemptRejected = true;
					}
					if (!nativeAttemptRejected || retryingWithoutNativeImages) {
						onEvent(event);
					}
					// See runPromptStreaming: terminal provider failures arrive as
					// message_end with stopReason "error", not as thrown errors.
					if (event.type === "message_end") {
						const terminalError = eventErrorMessage(event);
						if (terminalError) streamError = terminalError;
					}
					if (event.type === "message_update") {
						const ev = event.assistantMessageEvent;
						if (ev.type === "text_delta") output += ev.delta;
						else if (ev.type === "error") {
							streamError = ev.error.errorMessage || `LLM API error (stopReason: ${ev.error.stopReason})`;
							logger.error({ errorMessage: streamError, stopReason: ev.error.stopReason, sessionPath, elapsedMs: Date.now() - promptStartTime }, "LLM API stream error in runPromptStreamingInSession");
						}
					}
				});
				try {
					await withAttachmentContext(session, attachmentContext, () =>
						promptWithNativeImageFallback(session, prompt, nativeImages, {
							onRetry: () => {
								nativeAttemptRejected = false;
								output = "";
								streamError = undefined;
							},
							onFallback: () => {
								retryingWithoutNativeImages = true;
								output = "";
								streamError = undefined;
							},
						}));
				} finally {
					unsubscribe();
					obsUnsub();
				}
				if (lifecycle?.isCancellationRequested?.()) {
					outcome = { type: "aborted", reason: "cancelled", fullText: output.trim() };
				} else if (streamError) {
					outcome = { type: "error", error: new Error(streamError), fullText: output.trim() };
				} else {
					outcome = { type: "completed", fullText: output.trim() };
				}
			}
		} catch (error) {
			outcome = lifecycle?.isCancellationRequested?.()
				? { type: "aborted", reason: "cancelled", error, fullText: output.trim() }
				: { type: "error", error, fullText: output.trim() };
		}

		// Finalization is deliberately inside the enqueue slot. The active token
		// remains bound until persistence confirmation, resource teardown and the
		// unique terminal event have all completed.
		try {
			await finalizePromptRun(outcome, lifecycle, sessionPath);
		} finally {
			if (_activePromptToken === lifecycle?.token) _activePromptToken = null;
		}
		if (outcome.type === "error") throw outcome.error instanceof Error ? outcome.error : new Error("Prompt failed");
		return outcome.fullText ?? "";
	});
}

export type PromptRunOutcome =
	| { type: "completed"; fullText: string }
	| { type: "error"; error: unknown; fullText?: string }
	| { type: "aborted"; reason: string; error?: unknown; fullText?: string };

export interface PromptRunLifecycle {
	token?: string;
	shouldStart?: () => boolean | Promise<boolean>;
	isCancellationRequested?: () => boolean;
	onStart?: () => void | Promise<void>;
	onFinish: (outcome: PromptRunOutcome) => void | Promise<void>;
	onFinalizeFailure: (outcome: PromptRunOutcome, error: unknown) => void | Promise<void>;
}

/** Complete primary/fallback finalization before the caller releases its queue slot. */
export async function finalizePromptRun(
	outcome: PromptRunOutcome,
	lifecycle: PromptRunLifecycle | undefined,
	sessionPath = "",
): Promise<void> {
	if (!lifecycle) return;
	try {
		await lifecycle.onFinish(outcome);
	} catch (error) {
		try {
			await lifecycle.onFinalizeFailure(outcome, error);
		} catch (finalizeError) {
			try {
				logger.error({ error, finalizeError, sessionPath }, "prompt finalization fallback failed");
			} catch {
				// Logging must not widen the serialized finalization boundary.
			}
		}
	}
}
