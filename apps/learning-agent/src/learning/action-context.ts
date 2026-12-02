import { isSafeRecordId } from "../courses/types.js";
import type { CourseStatus } from "../courses/types.js";
import type { CourseStore } from "../courses/course-store.js";
import { looksLikeSyntheticConceptLabel } from "../shared/concept-id.js";
import {
	recommendNextLearningActions,
	type LearningAction,
	type LearningRecommendation,
	type LearningRecommendationReason,
} from "./recommendations.js";
import type {
	KnowledgeState,
	LearnerProfile,
	LearningEvent,
	MisconceptionRepairTarget,
} from "../memory/learner/types.js";
import {
	repairTargetSummary,
	resolveRepairTarget,
	type RepairTargetRefusalCode,
} from "./repair-target.js";

/**
 * E5.1 — the server-side contract for one recommendation-driven learning action.
 *
 * The recommendation is a read-only decision; an *action intent* is the learner
 * saying "do that one". This module answers the only question the entry points
 * are allowed to ask: does the intent still describe this learner's current L1
 * state, and which course/concept does it really belong to?
 *
 * Trust boundary:
 * - the client names a concept id, an action and a reason code; it cannot name
 *   a mastery, a state label, an evidence count or a course for a state that
 *   already has one;
 * - the rules are re-evaluated here at the server's instant (`recommendNext-
 *   LearningActions`), so a stale card is detected instead of executed;
 * - a course is read from `KnowledgeState.course_id` and the course store —
 *   never inferred from a display name, a session title or the current page.
 *
 * This is not a second recommendation engine: it calls the existing pure rule
 * layer and only adds the identity + freshness check the action entry needs.
 */

export const LEARNING_ACTIONS: readonly LearningAction[] = ["learn", "review", "practice", "diagnose", "transfer"];
export const LEARNING_RECOMMENDATION_REASONS: readonly LearningRecommendationReason[] = [
	"active_misconception",
	"review_due",
	"fragile_evidence",
	"learning_needs_diagnosis",
	"stable_transfer",
];

/** Rules are 1:1 with actions; a mismatched pair is a client error, not a fallback. */
const ACTION_FOR_REASON: Record<LearningRecommendationReason, LearningAction> = {
	active_misconception: "learn",
	review_due: "review",
	fragile_evidence: "practice",
	learning_needs_diagnosis: "diagnose",
	stable_transfer: "transfer",
};

const MAX_BRIEF_MISCONCEPTIONS = 3;
const MAX_MISCONCEPTION_CHARS = 240;

export interface LearningActionIntent {
	concept_id: string;
	action: LearningAction;
	reason_code: LearningRecommendationReason;
	/**
	 * The course the client believes this action belongs to. Optional for a
	 * legacy state with no course_id; when the state *does* have a course, a
	 * missing or different value is refused instead of guessed.
	 */
	course_id?: string;
	/**
	 * E5.2-B1: the misconception the learner wants to repair.
	 *
	 * A *candidate* only. When present, the server resolves it through the B0
	 * authoritative entry and answers with a confirmed target (or the reason it
	 * could not). Its presence is what puts the action into repair-teaching
	 * mode; its absence never implies repair mode.
	 */
	misconception_id?: string;
	/** The snapshot instant the card was rendered at. Informational only. */
	as_of?: string;
}

export interface ActionConceptView {
	concept_id: string;
	name?: string;
	name_available: boolean;
	/** `null` for a legacy state that belongs to no course. */
	course_id: string | null;
}

export interface ActionCourseView {
	course_id: string;
	title: string;
	status: CourseStatus;
}

export interface ActionMisconceptionView {
	misconception_id: string;
	description: string;
	severity?: number;
}

export type ActionContextFailureCode =
	| "concept_not_found"
	| "no_recommendation"
	| "recommendation_changed"
	| "concept_course_mismatch"
	| "course_required"
	| "course_not_found"
	| "course_not_active"
	| "course_unavailable";

export type LearningActionResolution =
	| {
		status: "ok";
		intent: LearningActionIntent;
		concept: ActionConceptView;
		course: ActionCourseView | null;
		recommendation: LearningRecommendation;
		/** Active misconceptions of this concept, newest/severest first, clipped. */
		misconceptions: ActionMisconceptionView[];
		/**
		 * True when the stored state has no course of its own. The action may run
		 * in a course the learner picked, but that never re-attributes the state.
		 */
		unclassified: boolean;
		/**
		 * E5.2-B1: the confirmed misconception repair target of this teaching
		 * action. Present only when the intent named a candidate *and* the server
		 * qualified it; ordinary teaching never carries one.
		 */
		repair_target?: MisconceptionRepairTarget;
		/**
		 * Why a requested target was not established. The action itself still
		 * succeeds as ordinary teaching — the learner is never blocked from
		 * learning, only from a formal verification claim.
		 */
		repair_target_refusal?: { code: RepairTargetRefusalCode; message: string };
	}
	| {
		status: "stale" | "rejected";
		code: ActionContextFailureCode;
		message: string;
		concept?: ActionConceptView;
		course?: ActionCourseView | null;
		/** Present when the rules still produce something actionable. */
		current?: LearningRecommendation;
	};

export class LearningActionIntentError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "LearningActionIntentError";
	}
}

function fail(message: string): never {
	throw new LearningActionIntentError(message);
}

function readObject(value: unknown, allowed: readonly string[]): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) fail("行动意图必须是对象");
	const record = value as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		if (!allowed.includes(key)) fail(`行动意图包含未知字段: ${key}`);
	}
	return record;
}

/**
 * Parse and validate the client's claim.
 *
 * Shape only: nothing here is treated as fact. `concept_id` and `course_id`
 * use the same identifier alphabet as the rest of the learning API.
 */
export function parseLearningActionIntent(value: unknown): LearningActionIntent {
	const record = readObject(value, ["concept_id", "action", "reason_code", "course_id", "misconception_id", "as_of"]);
	const conceptId = record.concept_id;
	// `concept_<hash>` is a legitimate derived identity here (unlike a *name*),
	// so only the shared identifier alphabet is enforced.
	if (!isSafeRecordId(conceptId)) {
		fail("concept_id 不合法");
	}
	const action = record.action;
	if (typeof action !== "string" || !LEARNING_ACTIONS.includes(action as LearningAction)) {
		fail("action 不在允许范围内");
	}
	const reason = record.reason_code;
	if (typeof reason !== "string" || !LEARNING_RECOMMENDATION_REASONS.includes(reason as LearningRecommendationReason)) {
		fail("reason_code 不在允许范围内");
	}
	const typedReason = reason as LearningRecommendationReason;
	if (ACTION_FOR_REASON[typedReason] !== action) {
		fail("action 与 reason_code 不匹配");
	}
	if (record.course_id !== undefined && !isSafeRecordId(record.course_id)) {
		fail("course_id 不合法");
	}
	// E5.2-B1: a candidate record id, not a target. It is resolved below.
	if (record.misconception_id !== undefined && !isSafeRecordId(record.misconception_id)) {
		fail("misconception_id 不合法");
	}
	let asOf: string | undefined;
	if (record.as_of !== undefined) {
		if (typeof record.as_of !== "string" || !Number.isFinite(Date.parse(record.as_of))) {
			fail("as_of 不是有效时间");
		}
		asOf = record.as_of;
	}
	return {
		concept_id: conceptId,
		action: action as LearningAction,
		reason_code: typedReason,
		...(record.course_id !== undefined ? { course_id: record.course_id as string } : {}),
		...(record.misconception_id !== undefined ? { misconception_id: record.misconception_id as string } : {}),
		...(asOf ? { as_of: asOf } : {}),
	};
}

function trustedName(state: KnowledgeState): string | undefined {
	const name = typeof state.concept_name === "string" ? state.concept_name.trim() : "";
	if (!name) return undefined;
	if (name === state.concept_id.trim()) return undefined;
	if (looksLikeSyntheticConceptLabel(name)) return undefined;
	return name;
}

function conceptView(state: KnowledgeState): ActionConceptView {
	const name = trustedName(state);
	const courseId = typeof state.course_id === "string" ? state.course_id.trim() : "";
	return {
		concept_id: state.concept_id,
		...(name ? { name } : {}),
		name_available: Boolean(name),
		course_id: courseId || null,
	};
}

function activeMisconceptions(profile: LearnerProfile, conceptId: string): ActionMisconceptionView[] {
	if (!Array.isArray(profile.misconceptions)) return [];
	return profile.misconceptions
		.filter((item) => item && item.concept_id === conceptId && item.status === "active")
		.sort((a, b) => {
			const severity = (typeof b.severity === "number" ? b.severity : 0)
				- (typeof a.severity === "number" ? a.severity : 0);
			if (severity !== 0) return severity;
			return (b.last_seen_at ?? "").localeCompare(a.last_seen_at ?? "");
		})
		.slice(0, MAX_BRIEF_MISCONCEPTIONS)
		.map((item) => ({
			misconception_id: item.misconception_id,
			description: item.description.trim().slice(0, MAX_MISCONCEPTION_CHARS),
			...(typeof item.severity === "number" ? { severity: item.severity } : {}),
		}));
}

function courseView(course: { course_id: string; title: string; status: CourseStatus }): ActionCourseView {
	return { course_id: course.course_id, title: course.title, status: course.status };
}

export interface ResolveLearningActionDeps {
	profile: LearnerProfile;
	courseStore: CourseStore | undefined;
	/** Ledger rows; needed only to qualify a misconception repair target. */
	events?: readonly LearningEvent[];
	/** Injected for deterministic tests; the route passes `new Date()`. */
	now: Date;
}

/**
 * Re-evaluate one action intent against the stored L1 state and the course store.
 *
 * Read-only: no evidence, no checkpoint, no profile write, no model call.
 */
export async function resolveLearningAction(
	deps: ResolveLearningActionDeps,
	intent: LearningActionIntent,
): Promise<LearningActionResolution> {
	const state = deps.profile.knowledge_states.find((item) => item?.concept_id === intent.concept_id);
	if (!state) {
		return {
			status: "rejected",
			code: "concept_not_found",
			message: "学习档案中找不到这个知识点，建议可能已经过期。",
		};
	}
	const concept = conceptView(state);
	const current = recommendNextLearningActions(deps.profile, deps.now, {
		conceptId: intent.concept_id,
	})[0];
	if (!current) {
		return {
			status: "stale",
			code: "no_recommendation",
			message: "这个知识点目前没有可执行的建议，可能已被新的学习结果改变。",
			concept,
		};
	}
	if (current.action !== intent.action || current.reason_code !== intent.reason_code) {
		return {
			status: "stale",
			code: "recommendation_changed",
			message: "学习建议已经更新，请按最新建议重新确认。",
			concept,
			current,
		};
	}

	// Course identity: the stored state is authoritative. A client claim may only
	// confirm it, never replace it.
	const stateCourseId = concept.course_id;
	if (stateCourseId) {
		if (!intent.course_id) {
			return {
				status: "rejected",
				code: "course_required",
				message: "这个知识点属于一门课程，请从课程入口重新打开建议。",
				concept,
				current,
			};
		}
		if (intent.course_id !== stateCourseId) {
			return {
				status: "rejected",
				code: "concept_course_mismatch",
				message: "该知识点属于另一门课程，不能在当前课程中执行这次学习。",
				concept,
				current,
			};
		}
	}
	if (intent.course_id && !stateCourseId) {
		// A legacy state has no course of its own. Executing it inside a course
		// the learner explicitly picked is allowed (the same contract
		// `checkConceptScope` applies), but the state is never adopted: the
		// result says `unclassified` and keeps `concept.course_id = null`.
	}

	let course: ActionCourseView | null = null;
	if (stateCourseId || intent.course_id) {
		const lookupId = stateCourseId || intent.course_id!;
		if (!deps.courseStore) {
			return {
				status: "rejected",
				code: "course_unavailable",
				message: "课程数据暂不可用，本次不能开始学习。",
				concept,
				current,
			};
		}
		let found;
		try {
			found = await deps.courseStore.getCourse(lookupId);
		} catch {
			return {
				status: "rejected",
				code: "course_unavailable",
				message: "课程数据暂不可用，本次不能开始学习。",
				concept,
				current,
			};
		}
		if (!found) {
			return {
				status: "rejected",
				code: "course_not_found",
				message: stateCourseId
					? "这个知识点所属的课程已不存在，无法继续这次学习。"
					: "所选课程不存在，无法开始这次学习。",
				concept,
				current,
			};
		}
		course = courseView(found);
		// Same rule as every other learning write: history stays readable, only an
		// in-progress course may receive a new question or teaching turn.
		if (found.status !== "in_progress") {
			return {
				status: "rejected",
				code: "course_not_active",
				message: found.status === "archived"
					? "课程已归档，恢复课程后才能继续这次学习。"
					: found.status === "paused"
						? "课程已暂停，请先继续课程后再执行这次学习。"
						: "课程已完成，调整课程状态后才能继续这次学习。",
				concept,
				course,
				current,
			};
		}
	}

	// E5.2-B1: a named candidate may become the formal repair target of this
	// teaching turn. The refusal is reported, not thrown: the learner keeps an
	// ordinary explanation and only loses the formal verification claim.
	let repairTarget: MisconceptionRepairTarget | undefined;
	let repairTargetRefusal: { code: RepairTargetRefusalCode; message: string } | undefined;
	if (intent.misconception_id) {
		const target = resolveRepairTarget({
			profile: deps.profile,
			events: deps.events ?? [],
			concept_id: intent.concept_id,
			course_id: course?.course_id ?? null,
			candidate_id: intent.misconception_id,
			source: "learner_selected",
			now: deps.now,
		});
		if (target.status === "ok") repairTarget = target.target;
		else repairTargetRefusal = { code: target.code, message: target.message };
	}

	return {
		status: "ok",
		intent,
		concept,
		course,
		recommendation: current,
		misconceptions: activeMisconceptions(deps.profile, intent.concept_id),
		unclassified: !stateCourseId,
		...(repairTarget ? { repair_target: repairTarget } : {}),
		...(repairTargetRefusal ? { repair_target_refusal: repairTargetRefusal } : {}),
	};
}

const ACTION_LABEL: Record<LearningAction, string> = {
	learn: "学习与澄清",
	review: "到期复习",
	practice: "巩固练习",
	diagnose: "补充诊断",
	transfer: "迁移检验",
};

function basisLine(recommendation: LearningRecommendation): string {
	const basis = recommendation.evidence_basis;
	const parts = [`状态 ${basis.state_label ?? "未知"}`, `可追溯证据 ${basis.evidence_count} 条`];
	if (basis.last_result) parts.push(`最近一次结果 ${basis.last_result}`);
	if (basis.review_due_at) parts.push(`复习时间 ${basis.review_due_at.slice(0, 10)}`);
	if (basis.exposure_only) parts.push("只有接触记录，尚无独立回忆证据");
	if (basis.provenance_limited) parts.push("来源受限，仅供谨慎参考");
	return parts.join("；");
}

/**
 * The authoritative block the model sees for this turn.
 *
 * It is appended to the model-visible copy of the user message (the persisted
 * prompt stays verbatim), exactly like validated attachment context. Only
 * learner-profile facts and course titles appear here — never answers, rubrics,
 * evidence events or private assessment material.
 */
export function formatActionContextForModel(
	resolution: Extract<LearningActionResolution, { status: "ok" }>,
): string {
	const { concept, course, recommendation, misconceptions, unclassified } = resolution;
	const repairTarget = resolution.repair_target;
	const courseLine = unclassified
		? course
			? `未归类知识点，本次在《${course.title}》中学习（不会改变它的课程归属）`
			: "未归类（历史知识点，不属于任何课程）"
		: `${course?.title}（${course?.course_id}）`;
	const lines: string[] = [
		"## 本次学习行动（服务端已按学习档案校验）",
		"",
		`- 目标知识点：${concept.name ?? "名称待确认"}（${concept.concept_id}）`,
		`- 所属课程：${courseLine}`,
		`- 学习方式：${ACTION_LABEL[recommendation.action]}`,
		`- 推荐原因：${recommendation.reason_code} — ${recommendation.reason}`,
		`- 证据依据：${basisLine(recommendation)}`,
	];
	if (misconceptions.length > 0) {
		lines.push("- 学习档案中仍处于活跃状态的误区：");
		for (const item of misconceptions) {
			const severity = typeof item.severity === "number" ? `（严重度 ${item.severity.toFixed(2)}）` : "";
			lines.push(`  - ${item.description}${severity}`);
		}
	} else {
		lines.push("- 学习档案中没有该知识点的活跃误区记录；不要凭空假设一个误区。");
	}
	if (repairTarget) {
		// E5.2-B1: the target is the server's, not the model's. It is written here
		// so the explanation can be specific without ever naming an id.
		lines.push(
			"",
			"## 本次教学目标（服务端已确认的误区修复目标）",
			`- 要纠正的具体误区：${repairTargetSummary(repairTarget)}`,
			"- 这是本轮唯一的修复目标；不要改成其他误区，也不要扩大成整章复习。",
			"- 讲解结束时提出一道针对该误区的检查题，用于验证学习者是否真正理解正确概念。",
			"- 只有学习者作答后才可能改变学习记录；讲解本身不代表误区已修复。",
		);
	} else if (resolution.repair_target_refusal) {
		lines.push(
			"",
			`说明：本次没有建立正式的误区修复目标（${resolution.repair_target_refusal.message}）`,
			"请按普通讲解进行，不要宣称正在修复某条具体误区，也不要承诺这次会验证修复结果。",
		);
	}
	lines.push(
		"",
		"教学要求：",
		"- 本轮围绕上面的目标知识点展开，不要扩展到无关的基础知识复习。",
		"- 先确认学习者当前的理解方式，再针对已记录的误区给出反例、对比或澄清。",
		"- 讲解结束时提出一道需要学习者亲自作答的检查题；不要自问自答，也不要提前给出答案。",
		"- 讲解和对话本身不等于掌握；只有学习者作答并经正式流程记录证据后，知识状态才可能改变。",
		"- 不要声称误区已经修复、知识点已经掌握，也不要替学习者填写掌握度。",
	);
	return lines.join("\n");
}

/**
 * A chat turn carrying an action must be sent into a session bound to the same
 * course. Both sides may be unclassified (legacy concept in a legacy session);
 * anything else is a mismatch, because the evidence would otherwise be frozen
 * with the wrong course provenance.
 */
export function actionSessionCourseMatches(
	resolution: Extract<LearningActionResolution, { status: "ok" }>,
	sessionCourseId: string | null,
): boolean {
	const actionCourseId = resolution.course?.course_id ?? null;
	return actionCourseId === sessionCourseId;
}
