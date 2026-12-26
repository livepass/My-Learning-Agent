import { StringEnum } from "@earendil-works/pi-ai";
import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { loadEvents, loadProfile, recordEventAndUpdateProfile } from "./profile-store.js";
import { buildContextPack } from "./context-pack.js";
import { patchProfile, updateProfile } from "./profile-updater.js";
import { createLearningEvent } from "./types.js";
import { deriveConceptId, isDerivedConceptId } from "../../shared/concept-id.js";
import { createLearningEvidenceEvent } from "./evidence.js";
import {
	MisconceptionIdentityError,
	assertTrustedMisconceptionTarget,
} from "./misconception-identity.js";
import { projectLearnerKnowledge } from "./state-engine.js";
import { loadPrerequisiteEdges } from "./prerequisite-store.js";
import { evaluateTeachingEntry, formatTeachingEntryDecision } from "./teaching-entry-gate.js";
import { ConceptScopeError, type ConceptScopeErrorCode } from "./concept-scope-error.js";
import { logger } from "../../logger.js";
import type { KnowledgeState, LearnerProfile, LearningEvent } from "./types.js";

export { ConceptScopeError, type ConceptScopeErrorCode };

// ============================================================================
// TypeBox Schemas for complex types
// ============================================================================

const LearningGoalSchema = Type.Object({
	goal_id: Type.String({ description: "Unique goal identifier" }),
	title: Type.String({ description: "Goal title" }),
	type: StringEnum(["skill", "concept", "project", "exam", "habit"] as const),
	priority: Type.Number({ description: "Priority 0-1, higher is more important", minimum: 0, maximum: 1 }),
	status: StringEnum(["active", "paused", "completed", "archived"] as const),
	success_criteria: Type.Array(Type.String(), { description: "Measurable success criteria" }),
	source: StringEnum(["user_declared", "agent_inferred", "imported"] as const),
	updated_at: Type.String({ description: "ISO 8601 timestamp" }),
});

const KnowledgeStateSchema = Type.Object({
	concept_id: Type.String({ description: "Unique concept identifier, e.g. python.list_comprehension" }),
	concept_name: Type.String({ description: "Human-readable concept name" }),
	domain: Type.String({ description: "Knowledge domain, e.g. programming.python" }),
	mastery: Type.Number({ description: "Mastery level 0-1", minimum: 0, maximum: 1 }),
	confidence: Type.Number({ description: "Confidence in mastery estimate 0-1", minimum: 0, maximum: 1 }),
	stability: Type.Number({ description: "Knowledge stability 0-1", minimum: 0, maximum: 1 }),
	estimate_confidence: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
	stability_days: Type.Optional(Type.Number({ minimum: 0.25 })),
	retrievability: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
	state_label: Type.Optional(StringEnum(["unknown", "learning", "fragile", "review_due", "stable", "misconception"] as const)),
	last_evidence_at: Type.Optional(Type.String()),
	last_successful_retrieval_at: Type.Optional(Type.String()),
	last_result: Type.Optional(StringEnum(["correct", "partial", "incorrect", "unknown"] as const)),
	exposure_count: Type.Optional(Type.Integer({ minimum: 0 })),
	retrieval_count: Type.Optional(Type.Integer({ minimum: 0 })),
	lapse_count: Type.Optional(Type.Integer({ minimum: 0 })),
	successful_transfer_count: Type.Optional(Type.Integer({ minimum: 0 })),
	last_practiced_at: Type.Optional(Type.String({ description: "ISO 8601 timestamp" })),
	review_due_at: Type.Optional(Type.String({ description: "ISO 8601 timestamp for next review" })),
	evidence_ids: Type.Array(Type.String(), { description: "IDs of supporting learning events" }),
	diagnosis: Type.String({ description: "Current diagnosis of learner state on this concept" }),
	next_actions: Type.Array(Type.String(), { description: "Recommended next learning actions" }),
});

const MisconceptionSchema = Type.Object({
	misconception_id: Type.String({ description: "Unique misconception identifier" }),
	concept_id: Type.String({ description: "Related concept ID" }),
	description: Type.String({ description: "Description of the misconception" }),
	status: StringEnum(["active", "repairing", "resolved", "stale"] as const),
	severity: Type.Number({ description: "Severity 0-1", minimum: 0, maximum: 1 }),
	confidence: Type.Number({ description: "Confidence in this diagnosis 0-1", minimum: 0, maximum: 1 }),
	first_seen_at: Type.String({ description: "ISO 8601 timestamp" }),
	last_seen_at: Type.String({ description: "ISO 8601 timestamp" }),
	evidence_ids: Type.Array(Type.String(), { description: "IDs of supporting learning events" }),
	repair_strategy: Type.String({ description: "Strategy to fix this misconception" }),
});

const PreferencesSchema = Type.Object({
	explanation_style: Type.Optional(Type.Array(Type.String(), { description: "e.g. example_first, code_first, theory_first" })),
	practice_style: Type.Optional(Type.Array(Type.String(), { description: "e.g. small_steps, immediate_feedback" })),
	feedback_tone: Type.Optional(Type.Array(Type.String(), { description: "e.g. direct, encouraging, socratic" })),
	avoid: Type.Optional(Type.Array(Type.String(), { description: "Things to avoid in teaching" })),
});

// ============================================================================
// Tool Factory
// ============================================================================

export type SessionCourseScope =
	| { status: "course"; courseId: string }
	| { status: "unclassified" }
	| { status: "unavailable" };

export interface LearnerToolDependencies {
	/**
	 * Server-side session → course resolution (E5.2-B0-Final).
	 *
	 * The model cannot pass a course, and the session id used here comes from the
	 * runtime context, not from tool parameters. `unavailable` means the binding
	 * could not be read (or the session is unknown): the caller must fail closed.
	 */
	resolveSessionCourse?: (sessionId: string) => Promise<SessionCourseScope>;
}

/**
 * The session that is actually executing this tool call, taken from the runtime
 * context. Never read `params.session_id` here: that is a model claim.
 */
function executingSessionId(ctx: unknown): string | undefined {
	try {
		const manager = (ctx as { sessionManager?: { getSessionFile?: () => string | undefined } } | undefined)?.sessionManager;
		const file = manager?.getSessionFile?.();
		return file ? file.split(/[\\/]/).pop() ?? undefined : undefined;
	} catch {
		return undefined;
	}
}

type TrustedEvidenceScope =
	| { status: "course"; courseId: string }
	| { status: "unclassified" };

interface ConceptScopeViolation {
	code: "CONCEPT_COURSE_MISMATCH" | "CONCEPT_UNCLASSIFIED_TARGET";
	detail: string;
}

interface ConceptResolution {
	conceptId: string;
	conceptLabel?: string;
	violation?: ConceptScopeViolation;
}

/**
 * Resolve a display-name-shaped concept_id to an existing state's identity.
 *
 * E5.3-A-R2.4.1: matching is confined to the trusted course scope. The model
 * occasionally passes `concept_id: "变量"` even when the L1 state's id is a
 * derived hash; an exact, normalized match against exactly one existing
 * state's `concept_name` in the SAME course reuses that identity. A state that
 * already carries another course's attribution is never reused or silently
 * rewritten: it becomes a deferred refusal. When the current course has no
 * matching concept, the course-scoped identity mechanism derives a new, stable
 * `concept_<hash>` identity (or accepts an explicit machine id from the server)
 * so two courses never share a state.
 */
function normalizeConceptLabel(value: string): string {
	return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function isExplicitConceptId(value: string): boolean {
	const id = value.trim();
	if (!id) return false;
	if (isDerivedConceptId(id)) return true;
	if (/^concept_[A-Za-z0-9_]+$/.test(id)) return true;
	return /^[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9][A-Za-z0-9_-]*)+$/.test(id);
}

function conceptOwnershipViolation(
	state: KnowledgeState,
	scope: TrustedEvidenceScope,
): ConceptScopeViolation | undefined {
	const stored = typeof state.course_id === "string" ? state.course_id.trim() : "";
	if (scope.status === "unclassified") {
		if (stored) {
			return {
				code: "CONCEPT_COURSE_MISMATCH",
				detail: "该知识点属于某门课程，未归类会话不能写入",
			};
		}
		return undefined;
	}
	if (!stored) {
		return {
			code: "CONCEPT_UNCLASSIFIED_TARGET",
			detail: "该知识点尚未形成课程归属，不能在课程会话中写入",
		};
	}
	if (stored !== scope.courseId) {
		return {
			code: "CONCEPT_COURSE_MISMATCH",
			detail: "该知识点属于另一门课程，不能在当前课程中写入",
		};
	}
	return undefined;
}

/**
 * Resolve the concept target for one evidence record inside a trusted scope.
 *
 * Pure over the supplied profile so the exact same check runs at commit time
 * inside the learner-store critical section (see `validate`).
 */
function resolveExistingConceptIdAlias(
	profile: LearnerProfile,
	inputConceptId: string,
	scope: TrustedEvidenceScope,
): ConceptResolution {
	const input = typeof inputConceptId === "string" ? inputConceptId.trim() : "";
	if (!input) throw new ConceptScopeError("CONCEPT_INVALID", "知识点 ID 不能为空");

	const exact = profile.knowledge_states.find((state) => state.concept_id === input);
	if (exact) {
		const violation = conceptOwnershipViolation(exact, scope);
		return violation ? { conceptId: input, violation } : { conceptId: input };
	}

	const normalized = normalizeConceptLabel(input);
	const scopedStates = profile.knowledge_states.filter((state) => {
		const stored = typeof state.course_id === "string" ? state.course_id.trim() : "";
		return scope.status === "unclassified" ? !stored : stored === scope.courseId;
	});
	const matches = normalized
		? scopedStates.filter((state) => {
			const name = state.concept_name?.trim() ?? "";
			if (!name || name === state.concept_id || isDerivedConceptId(name)) return false;
			return normalizeConceptLabel(name) === normalized;
		})
		: [];
	if (matches.length > 1) {
		throw new ConceptScopeError("CONCEPT_AMBIGUOUS", `当前范围内存在多个同名知识点「${input}」，无法确定复用对象`);
	}
	if (matches.length === 1) {
		return { conceptId: matches[0]!.concept_id, conceptLabel: input };
	}

	if (isExplicitConceptId(input)) return { conceptId: input };

	const conceptId = deriveConceptId(input, {
		courseId: scope.status === "course" ? scope.courseId : undefined,
	});
	const derivedExisting = profile.knowledge_states.find((state) => state.concept_id === conceptId);
	if (derivedExisting) {
		const violation = conceptOwnershipViolation(derivedExisting, scope);
		return violation ? { conceptId, conceptLabel: input, violation } : { conceptId, conceptLabel: input };
	}
	return { conceptId, conceptLabel: input };
}

type RefusalKind = "required" | "unavailable" | "unclassified";

interface TrustedCourseResolution {
	sessionId: string;
	/** Never `unavailable`: that state is refused before returning. */
	scope: Exclude<SessionCourseScope, { status: "unavailable" }>;
	trustedScope: TrustedEvidenceScope;
	resolvedCourseId?: string;
	/** The authoritative resolver, reused for the commit-time re-check. */
	resolve: (sessionId: string) => Promise<SessionCourseScope>;
}

/**
 * E5.3-A-R2.4.2: the ONE trusted course resolution mechanism, shared by
 * `record_learning_evidence` and every `record_learning_event` that can touch
 * `knowledge_states`. The executing session comes from the runtime context
 * and its course from the server-side binding; neither is a model claim.
 * `refuse` only maps the refusal to another error family (misconception links
 * keep their own codes); it never changes the resolution rules.
 */
async function resolveTrustedCourse(
	ctx: unknown,
	deps: LearnerToolDependencies,
	refuse?: (kind: RefusalKind, message: string) => Error,
): Promise<TrustedCourseResolution> {
	const fail = (kind: RefusalKind, message: string): never => {
		if (refuse) throw refuse(kind, message);
		throw new ConceptScopeError(
			kind === "required" ? "CONCEPT_SESSION_REQUIRED" : "CONCEPT_SESSION_UNAVAILABLE",
			message,
		);
	};
	const sessionId = executingSessionId(ctx);
	if (!sessionId) return fail("required", "记录学习事件需要真实执行会话");
	const resolve = deps.resolveSessionCourse;
	if (!resolve) return fail("unavailable", "当前运行环境无法解析会话课程");
	let scope: SessionCourseScope;
	try {
		scope = await resolve(sessionId);
	} catch (err) {
		logger.warn({ err, sessionId }, "learner: course scope resolution failed");
		scope = { status: "unavailable" };
	}
	if (scope.status === "unavailable") return fail("unavailable", "会话课程归属暂时不可读，已拒绝写入");
	return {
		sessionId,
		scope,
		trustedScope: scope.status === "course"
			? { status: "course", courseId: scope.courseId }
			: { status: "unclassified" },
		resolvedCourseId: scope.status === "course" ? scope.courseId : undefined,
		resolve,
	};
}

function scopeMatches(latest: SessionCourseScope, scope: SessionCourseScope): boolean {
	return latest.status === scope.status
		&& (latest.status !== "course"
			|| (scope.status === "course" && latest.courseId === scope.courseId));
}

/** Re-resolve once inside the single-owner critical section. */
function makeCommitScope(
	resolve: (sessionId: string) => Promise<SessionCourseScope>,
	sessionId: string,
): () => Promise<SessionCourseScope> {
	let validatedScope: SessionCourseScope | undefined;
	return async () => {
		if (validatedScope) return validatedScope;
		try {
			validatedScope = await resolve(sessionId);
		} catch (err) {
			logger.warn({ err, sessionId }, "learner: course scope resolution failed at commit");
			validatedScope = { status: "unavailable" };
		}
		return validatedScope;
	};
}

function evidenceScopeOf(scope: SessionCourseScope): TrustedEvidenceScope {
	return scope.status === "course"
		? { status: "course", courseId: scope.courseId }
		: { status: "unclassified" };
}

/** Final concept check against the profile read inside the writer's mutex. */
function assertFinalConceptTarget(
	profile: LearnerProfile,
	rawConceptInput: string,
	scope: TrustedEvidenceScope,
	expectedId: string,
): void {
	let finalTarget: ConceptResolution;
	try {
		finalTarget = resolveExistingConceptIdAlias(profile, rawConceptInput, scope);
	} catch (err) {
		if (err instanceof ConceptScopeError) throw err;
		throw new ConceptScopeError("CONCEPT_TARGET_CHANGED", "知识点课程归属复核失败，已拒绝写入");
	}
	if (finalTarget.violation) {
		throw new ConceptScopeError(finalTarget.violation.code, finalTarget.violation.detail);
	}
	if (finalTarget.conceptId !== expectedId) {
		throw new ConceptScopeError("CONCEPT_TARGET_CHANGED", "知识点归属在提交前发生变化，已拒绝写入");
	}
}

/**
 * Create the L1 learner tools.
 * The dataDir and learnerId are captured in closure. When `isEnabled` is
 * provided and returns false, every tool short-circuits to a disabled notice
 * so the profile is neither read nor mutated.
 */
export function createLearnerTools(
	dataDir: string,
	learnerId: string,
	isEnabled?: () => boolean,
	l2DataDir?: string,
	isL2Enabled?: () => boolean,
	deps: LearnerToolDependencies = {},
): ToolDefinition[] {
	const L1_DISABLED_TEXT = "L1 学习者画像已在设置中关闭，当前不读取也不更新学习者画像。";
	const disabledResult = () => ({
		content: [{ type: "text" as const, text: L1_DISABLED_TEXT }],
		details: { disabled: true } as Record<string, unknown>,
	});

	const getLearnerContextTool = defineTool({
		name: "get_learner_context",
		label: "Get Learner Context",
		description:
			"读取当前学习者上下文包，包含活跃目标、相关概念掌握度、活跃误区和教学提示。在开始新对话或需要了解学习者状态时调用。",
		parameters: Type.Object({}),
		async execute() {
			if (isEnabled && !isEnabled()) return disabledResult();
			const profile = await loadProfile(dataDir);
			const pack = buildContextPack(profile, await loadEvents(dataDir));
			return {
				content: [{ type: "text" as const, text: JSON.stringify(pack, null, 2) }],
				details: {},
			};
		},
	});

	const recordLearningEventTool = defineTool({
		name: "record_learning_event",
		label: "Record Learning Event",
		description:
			"记录一个结构化的学习事件，并自动把确定性信号合入 L1 学习者画像。当观察到学习者声明/停止/切换目标、完成练习、接受讲解、自我评估、表达偏好、接收反馈或达到里程碑时调用。",
		parameters: Type.Object({
			event_type: StringEnum([
				"goal_declared",
				"exercise_attempt",
				"concept_explained",
				"self_assessed",
				"preference_stated",
				"feedback_received",
				"milestone_reached",
			] as const, { description: "Type of learning event" }),
			context: Type.Object({
				goal_id: Type.Optional(Type.String({ description: "Related goal ID" })),
				concept_ids: Type.Optional(Type.Array(Type.String(), { description: "Related concept IDs — reuse the IDs shown in the learner context; never pass display names or reworded labels" })),
				session_id: Type.Optional(Type.String({ description: "Current session ID" })),
			}),
				payload: Type.Record(Type.String(), Type.Unknown(), {
					description:
						"Event-specific data. For stopping a goal, include goal_description/action/reason such as { goal_description: '不再学习 Rust', action: 'archived' }. For switching goals, include previous_goal and goal.",
				}),
			derived_signals: Type.Optional(
				Type.Object({
					misconception_candidates: Type.Optional(Type.Array(Type.String(), { description: "Observed learner misconceptions or error patterns, e.g. ['thinks Rust ownership means the variable is destroyed after borrow']" })),
					affect: Type.Optional(Type.String({ description: "Detected affect, e.g. frustrated, confident" })),
					preference_candidates: Type.Optional(Type.Array(Type.String(), { description: "Observed learner preferences, e.g. ['prefers code-first explanations', '避免长篇理论']" })),
				}),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			try {
				if (isEnabled && !isEnabled()) return disabledResult();
				const rawConceptIds = params.context?.concept_ids ?? [];
				// E5.3-A-R2.4.2 P0-01/P0-02: every event that can create or update
				// a knowledge state uses the same trusted course resolution as
				// `record_learning_evidence`. Events with no concept targets (goal,
				// preference declarations) do not touch knowledge_states, so a
				// legacy runtime without a course resolver can still record them.
				const needsCourse = rawConceptIds.length > 0;
				let trusted: TrustedCourseResolution | undefined;
				try {
					trusted = await resolveTrustedCourse(ctx, deps);
				} catch (err) {
					if (needsCourse) throw err;
					logger.warn({ err }, "learner: course scope unavailable for a stateless event");
				}

				const trustedScope = trusted?.trustedScope ?? { status: "unclassified" as const };
				const resolutions: ConceptResolution[] = [];
				if (needsCourse && trusted) {
					const profileBefore = await loadProfile(dataDir);
					for (const raw of rawConceptIds) {
						const resolution = resolveExistingConceptIdAlias(profileBefore, raw, trustedScope);
						// Collect first: one illegal target must reject the whole
						// multi-concept event, never a partial commit.
						resolutions.push(resolution);
					}
					for (const resolution of resolutions) {
						if (resolution.violation) {
							throw new ConceptScopeError(resolution.violation.code, resolution.violation.detail);
						}
					}
				}
				const conceptIds = resolutions.length
					? Array.from(new Set(resolutions.map((item) => item.conceptId)))
					: rawConceptIds;
				const context: LearningEvent["context"] = {
					...(params.context?.goal_id ? { goal_id: params.context.goal_id } : {}),
					...(conceptIds.length ? { concept_ids: conceptIds } : {}),
					...(trusted ? { session_id: trusted.sessionId } : {}),
				};
				const event = createLearningEvent(
					learnerId,
					params.event_type,
					context,
					params.payload as Record<string, unknown>,
					params.derived_signals,
				);
				if (trusted?.resolvedCourseId) event.course_id = trusted.resolvedCourseId;

				const commitScope = trusted ? makeCommitScope(trusted.resolve, trusted.sessionId) : undefined;
				const result = await recordEventAndUpdateProfile(dataDir, event, {
					validate: async (profile) => {
						if (!trusted || !commitScope) return;
						const latest = await commitScope();
						if (!scopeMatches(latest, trusted.scope)) {
							throw new ConceptScopeError("CONCEPT_SESSION_CHANGED", "执行会话的课程归属已变化，已拒绝写入学习事件");
						}
						const latestScope = evidenceScopeOf(latest);
						for (let index = 0; index < resolutions.length; index += 1) {
							assertFinalConceptTarget(
								profile,
								rawConceptIds[index]!,
								latestScope,
								resolutions[index]!.conceptId,
							);
						}
						// A resolved target may differ from the committed context
						// only if the caller supplied no trusted scope (legacy path).
						if (latest.status === "course" && event.course_id !== latest.courseId) {
							throw new ConceptScopeError("CONCEPT_SESSION_CHANGED", "学习事件的课程归属在提交前发生变化，已拒绝写入");
						}
					},
				});
				const profile = result.profile;
				const status = result.status === "duplicate"
					? `学习事件已存在，未重复记录: ${result.event.event_id} (${event.event_type})`
					: `学习事件已记录并同步画像: ${result.event.event_id} (${event.event_type})`;
				return {
					content: [
						{
							type: "text" as const,
							text: `${status}，当前画像版本 ${profile.version}`,
						},
					],
					details: {
						event_id: result.event.event_id,
						profile_version: profile.version,
						duplicate: result.status === "duplicate",
					},
				};
			} catch (err) {
				logger.warn({ err, params }, "record_learning_event tool failed");
				throw err;
			}
		},
		});

	const recordLearningEvidenceTool = defineTool({
		name: "record_learning_evidence",
		label: "Record Learning Evidence",
		description:
			"记录学生实际表现形成的结构化证据。用于诊断题、独立回忆、应用或迁移后的结果；讲解完成本身只能记录 exposure，不能当作掌握。不要用它猜测学生会不会。",
		parameters: Type.Object({
			concept_id: Type.String({ description: "Stable concept ID from the learner context (e.g. concept_xxx or physics.force_decomposition). Reuse the ID already shown for this concept; never use a display name or a reworded label as a new concept_id." }),
			kind: StringEnum([
				"exposure",
				"recognition",
				"guided_recall",
				"free_recall",
				"application",
				"transfer",
				"self_report",
				"manual_override",
			] as const),
			result: StringEnum(["correct", "partial", "incorrect", "unknown"] as const),
			score: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
			hint_level: Type.Optional(Type.Integer({ minimum: 0, maximum: 3, description: "0 无提示；3 表示答案已揭示" })),
			delay_seconds: Type.Optional(Type.Number({ minimum: 0 })),
			transfer_distance: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
			learner_confidence: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
			evaluator: StringEnum(["deterministic", "rubric", "model", "teacher", "self"] as const),
			evaluator_confidence: Type.Number({ minimum: 0, maximum: 1 }),
			session_id: Type.Optional(Type.String()),
			misconception_id: Type.Optional(Type.String({
				description: "修复检查所针对的已知误区 ID；仅在 assess_learning_prerequisites 返回该 ID 时填写。",
			})),
			dedupe_key: Type.Optional(Type.String({ description: "Stable key for retry-safe writes" })),
			metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			try {
				if (isEnabled && !isEnabled()) return disabledResult();
				const misconceptionId = params.misconception_id;
				const rawConceptInput = params.concept_id;

				// E5.3-A-R2.4.1: every evidence record — not only misconception
				// links — takes its course attribution from the actually executing
				// session's server-side binding. A missing/unreadable binding fails
				// closed; the model's own `session_id` / `course_id` claims are
				// ignored and overwritten by the runtime facts below.
				// E5.3-A-R2.4.2: the resolution itself now lives in the shared
				// `resolveTrustedCourse`, used by both event tools.
				const trusted = await resolveTrustedCourse(ctx, deps, misconceptionId
					? (kind, message) => new MisconceptionIdentityError(
						kind === "required" ? "MISCONCEPTION_SESSION_REQUIRED" : "MISCONCEPTION_SESSION_UNAVAILABLE",
						kind === "unavailable" ? "会话课程归属暂时不可读，已拒绝关联" : message,
					)
					: undefined);
				const { sessionId, scope } = trusted;
				const { trustedScope, resolvedCourseId } = trusted;
				const resolveSessionCourse = trusted.resolve;
				if (scope.status === "unclassified" && misconceptionId) {
					throw new MisconceptionIdentityError("MISCONCEPTION_COURSE_REQUIRED", "该会话尚未归属课程，不能写入误区关联");
				}

				// Resolve the concept identity inside the trusted scope. Existing
				// states from another course (or classified states from an
				// unclassified session) are refused at commit; a unique exact-name
				// match in the same course reuses its stable id; a new label gets
				// the course-scoped derived id.
				const profileBefore = await loadProfile(dataDir);
				const resolution = resolveExistingConceptIdAlias(profileBefore, rawConceptInput, trustedScope);
				const conceptId = resolution.conceptId;
				const event = createLearningEvidenceEvent(learnerId, {
					...params,
					concept_id: conceptId,
					...(resolution.conceptLabel ? { concept_label: resolution.conceptLabel } : {}),
					hint_level: (params.hint_level ?? 0) as 0 | 1 | 2 | 3,
				});
				event.context.session_id = sessionId;
				event.evidence!.session_id = sessionId;
				if (resolvedCourseId) event.evidence!.course_id = resolvedCourseId;
				else delete event.evidence!.course_id;

				// Deduplication, evidence projection and misconception transitions
				// all happen inside the single owner commit; this tool must not
				// write a second time or a crash between the two writes would lose
				// part of the derived state.
				const commitScope = makeCommitScope(resolveSessionCourse, sessionId);
				const result = await recordEventAndUpdateProfile(dataDir, event, {
					validate: async (profile, events) => {
						const latest = await commitScope();
						if (misconceptionId) {
							// Re-resolve at commit time: the binding may have changed
							// while the tool was working. This is not cross-store
							// atomicity, but it does reject a link whose course no
							// longer matches.
							if (latest.status !== "course" || latest.courseId !== resolvedCourseId) {
								throw new MisconceptionIdentityError("MISCONCEPTION_SESSION_CHANGED", "会话课程归属已变化，已拒绝关联");
							}
							// E5.2-B0-Closure C01: the agent does not re-implement any
							// identity, ambiguity, course or provenance rule. It calls
							// the same authoritative resolver B1/B3 will use, with the
							// session's server-resolved course, and only
							// `allow_unknown` (a history with no contradiction may still
							// be linked).
							const target = assertTrustedMisconceptionTarget(profile, {
								misconception_id: misconceptionId,
								concept_id: event.evidence!.concept_id,
								course_id: resolvedCourseId,
								provenance_policy: "allow_unknown",
								events,
							});
							logger.info(
								{ misconceptionId, status: target.status },
								"misconception evidence linked",
							);
						}
						const latestMatches = scopeMatches(latest, scope);
						if (!latestMatches) {
							throw new ConceptScopeError("CONCEPT_SESSION_CHANGED", "执行会话的课程归属已变化，已拒绝写入学习证据");
						}
						if (resolution.violation) {
							throw new ConceptScopeError(resolution.violation.code, resolution.violation.detail);
						}
						// Final concept-scope check against the profile read inside
						// the single-writer critical section: a new state, a name
						// collision or a course attribution changed after the first
						// read must not be committed under a stale target.
						assertFinalConceptTarget(
							profile,
							rawConceptInput,
							evidenceScopeOf(latest),
							event.evidence!.concept_id,
						);
					},
				});
				const state = result.profile.knowledge_states
					.find((item) => item.concept_id === conceptId);

				const evidenceId = result.event.evidence?.evidence_id;
				const prefix = result.status === "duplicate"
					? "学习证据已存在，未重复计分"
					: "学习证据已记录";
				return {
					content: [{
						type: "text" as const,
						text: `${prefix}: ${evidenceId}；当前状态 ${state?.state_label ?? "unknown"}。`,
					}],
					details: {
						event_id: result.event.event_id,
						evidence_id: evidenceId,
						duplicate: result.status === "duplicate",
						state,
					},
				};
			} catch (err) {
				logger.warn({ err, params }, "record_learning_evidence tool failed");
				throw err;
			}
		},
	});

	const assessLearningPrerequisitesTool = defineTool({
		name: "assess_learning_prerequisites",
		label: "Assess Learning Prerequisites",
		description:
			"在正式讲解学习问题前评估必要前置知识。先识别当前任务所需的最小前置集合；L2 显式关系会自动读取，缺失时可提交少量低置信模型推断。若目标已是基础原子概念，设置 is_atomic=true 并直接教学。",
		parameters: Type.Object({
			target_concept_id: Type.String(),
			task_scope: Type.Optional(Type.String({ description: "当前题型、难度和讲解目标" })),
			mode: StringEnum(["learning", "direct_task", "urgent"] as const),
			is_atomic: Type.Boolean({ description: "目标是否已达到本次教学无需继续追溯的原子概念边界" }),
			skip_diagnosis: Type.Optional(Type.Boolean()),
			prerequisites: Type.Optional(Type.Array(Type.Object({
				concept_id: Type.String(),
				relation: Type.Optional(StringEnum(["required", "supporting"] as const)),
				required_level: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
				importance: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
				source: Type.Optional(StringEnum(["curated", "teacher", "imported", "model_inferred"] as const)),
				source_confidence: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
				rationale: Type.Optional(Type.String()),
				scope: Type.Optional(Type.String()),
			}))),
		}),
		async execute(_toolCallId, params) {
			try {
				if (isEnabled && !isEnabled()) return disabledResult();
				const stored = !isL2Enabled || isL2Enabled()
					? loadPrerequisiteEdges(l2DataDir, params.target_concept_id, { scope: params.task_scope })
					: [];
				const inferred = (params.prerequisites ?? []).map((item) => ({
					target_concept_id: params.target_concept_id,
					prerequisite_concept_id: item.concept_id,
					relation: item.relation ?? "required" as const,
					required_level: item.required_level ?? 0.65,
					importance: item.importance ?? 0.8,
					source: item.source ?? "model_inferred" as const,
					source_confidence: item.source_confidence ?? 0.45,
					rationale: item.rationale ?? "模型根据当前题目推断的候选前置知识。",
					scope: item.scope ?? params.task_scope,
				}));
				const profile = await loadProfile(dataDir);
				const states = projectLearnerKnowledge(profile, await loadEvents(dataDir));
				const decision = evaluateTeachingEntry({
					target_concept_id: params.target_concept_id,
					task_scope: params.task_scope,
					mode: params.mode,
					is_atomic: params.is_atomic,
					skip_diagnosis: params.skip_diagnosis,
					prerequisites: [...stored, ...inferred],
				}, states);
				return {
					content: [{ type: "text" as const, text: formatTeachingEntryDecision(decision) }],
					details: { decision },
				};
			} catch (err) {
				logger.warn({ err, params }, "assess_learning_prerequisites tool failed");
				throw err;
			}
		},
	});

	const patchLearnerProfileTool = defineTool({
		name: "patch_learner_profile",
		label: "Patch Learner Profile",
		description:
			"低成本局部更新 L1 学习者画像。用于在一次学习互动后调整某个概念的掌握度/诊断/复习时间，追加偏好或画像摘要；不需要提交完整知识状态对象。",
		parameters: Type.Object({
			concept_id: Type.Optional(Type.String({ description: "Concept ID to create or patch, e.g. rust.ownership" })),
			concept_name: Type.Optional(Type.String({ description: "Human-readable concept name" })),
			domain: Type.Optional(Type.String({ description: "Knowledge domain, e.g. programming.rust" })),
			mastery_delta: Type.Optional(Type.Number({ description: "Small mastery adjustment, e.g. 0.03 or -0.02" })),
			mastery: Type.Optional(Type.Number({ description: "Absolute mastery 0-1", minimum: 0, maximum: 1 })),
			confidence: Type.Optional(Type.Number({ description: "Confidence 0-1", minimum: 0, maximum: 1 })),
			stability_delta: Type.Optional(Type.Number({ description: "Knowledge stability adjustment" })),
			diagnosis: Type.Optional(Type.String({ description: "Updated diagnosis for this concept" })),
			next_actions_append: Type.Optional(Type.Array(Type.String(), { description: "Next actions to append" })),
			evidence_ids_append: Type.Optional(Type.Array(Type.String(), { description: "Supporting event IDs to append" })),
			last_practiced_at: Type.Optional(Type.String({ description: "ISO 8601 timestamp" })),
			review_due_at: Type.Optional(Type.String({ description: "ISO 8601 timestamp" })),
			preferences_append: Type.Optional(PreferencesSchema),
			profile_summary_append: Type.Optional(Type.String({ description: "One concise sentence to append to profile summary" })),
		}),
		async execute(_toolCallId, params) {
			try {
				if (isEnabled && !isEnabled()) return disabledResult();
				const updated = await patchProfile(dataDir, params);
				return {
					content: [
						{
							type: "text" as const,
							text: `学习者画像已局部更新至版本 ${updated.version}`,
						},
					],
					details: { version: updated.version },
				};
			} catch (err) {
				logger.warn({ err, params }, "patch_learner_profile tool failed");
				throw err;
			}
		},
	});

	const updateLearnerProfileTool = defineTool({
		name: "update_learner_profile",
		label: "Update Learner Profile",
		description:
			"更新学习者画像的特定字段。可以更新目标、知识状态、误区、偏好和画像摘要。数组字段按 ID 合并（已存在则替换，不存在则新增）。",
		parameters: Type.Object({
			goals: Type.Optional(Type.Array(LearningGoalSchema)),
			knowledge_states: Type.Optional(Type.Array(KnowledgeStateSchema)),
			misconceptions: Type.Optional(Type.Array(MisconceptionSchema)),
			preferences: Type.Optional(PreferencesSchema),
			profile_summary: Type.Optional(Type.String({ description: "Updated profile summary text" })),
		}),
		async execute(_toolCallId, params) {
			try {
				if (isEnabled && !isEnabled()) return disabledResult();
				const updated = await updateProfile(dataDir, params);
				return {
					content: [
						{
							type: "text" as const,
							text: `学习者画像已更新至版本 ${updated.version}`,
						},
					],
					details: { version: updated.version },
				};
			} catch (err) {
				logger.warn({ err, params }, "update_learner_profile tool failed");
				throw err;
			}
		},
	});

	const reviewLearnerProfileTool = defineTool({
		name: "review_learner_profile",
		label: "Review Learner Profile",
		description:
			"展示完整的学习者画像，供用户查看、修正或删除。当用户请求查看自己的学习状态时调用。",
		parameters: Type.Object({}),
		async execute() {
			if (isEnabled && !isEnabled()) return disabledResult();
			const profile = await loadProfile(dataDir);
			const summary = [
				`学习者 ID: ${profile.learner_id}`,
				`版本: ${profile.version}`,
				`更新时间: ${profile.updated_at}`,
				``,
				`## 学习目标 (${profile.goals.length})`,
				...profile.goals.map(
					(g) => `- [${g.status}] ${g.title} (优先级: ${g.priority}, 类型: ${g.type})`,
				),
				``,
				`## 知识状态 (${profile.knowledge_states.length})`,
				...profile.knowledge_states.map(
					(ks) =>
						`- ${ks.concept_name} (${ks.concept_id}): 掌握度 ${ks.mastery.toFixed(2)}, 置信度 ${ks.confidence.toFixed(2)}\n  诊断: ${ks.diagnosis}`,
				),
				``,
				`## 误区 (${profile.misconceptions.length})`,
				...profile.misconceptions.map(
					(m) => `- [${m.status}] ${m.description} (严重度: ${m.severity.toFixed(2)})`,
				),
				``,
				`## 偏好`,
				`- 讲解风格: ${profile.preferences.explanation_style.join(", ") || "未设定"}`,
				`- 练习风格: ${profile.preferences.practice_style.join(", ") || "未设定"}`,
				`- 反馈语气: ${profile.preferences.feedback_tone.join(", ") || "未设定"}`,
				`- 避免: ${profile.preferences.avoid.join(", ") || "未设定"}`,
				``,
				`## 画像摘要`,
				profile.profile_summary || "暂无摘要",
			];

			return {
				content: [{ type: "text" as const, text: summary.join("\n") }],
				details: {},
			};
		},
	});

	return [
		getLearnerContextTool,
		recordLearningEventTool,
		recordLearningEvidenceTool,
		assessLearningPrerequisitesTool,
		patchLearnerProfileTool,
		updateLearnerProfileTool,
		reviewLearnerProfileTool,
	];
}
