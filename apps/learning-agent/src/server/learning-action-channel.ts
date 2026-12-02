import { loadEvents, loadProfile } from "../memory/learner/profile-store.js";
import { resolveCourseContext } from "../courses/course-context.js";
import type { CourseStore } from "../courses/course-store.js";
import type { LearningEvent, MisconceptionRepairTarget } from "../memory/learner/types.js";
import type { RuntimePaths } from "../runtime.js";
import {
	LearningActionIntentError,
	actionSessionCourseMatches,
	formatActionContextForModel,
	parseLearningActionIntent,
	resolveLearningAction,
} from "../learning/action-context.js";

/**
 * E5.1 — the chat-turn half of the learning-action contract.
 *
 * Both chat endpoints accept an optional `learning_action`. It is resolved
 * against the stored L1 state *before* any stream state or model call exists,
 * and the result is injected into the model-visible copy of the user message
 * (the persisted prompt is untouched). The other half — the confirmation screen
 * — reads the same resolver through `POST /api/learner/action-context`.
 *
 * Deliberately absent: any client-authored course or concept text in the model
 * block. The block is built from the profile and course store only, so a
 * tampered request either matches the stored identity or is refused.
 */

export interface ChatActionRefusal {
	status: 400 | 409 | 503;
	body: { error: string; message: string; code?: string; category?: string };
}

export type ChatActionContextResult =
	| {
		ok: true;
		text: string;
		/**
		 * E5.2-B1-Final F02: the target the server confirmed for this teaching
		 * turn. The chat route records it as the turn starts; the model block is
		 * built from the same resolution, so both name one target.
		 */
		target?: MisconceptionRepairTarget;
	}
	| { ok: false; refusal: ChatActionRefusal };

export interface ChatActionContextInput {
	paths: RuntimePaths;
	courseStore: CourseStore | undefined;
	/** The conversation the prompt will be delivered to; never the runtime's current one. */
	sessionId: string;
	raw: unknown;
}

export async function buildChatLearningActionContext(
	input: ChatActionContextInput,
): Promise<ChatActionContextResult> {
	let intent;
	try {
		intent = parseLearningActionIntent(input.raw);
	} catch (err) {
		return {
			ok: false,
			refusal: {
				status: 400,
				body: {
					error: "invalid_learning_action",
					message: err instanceof LearningActionIntentError ? err.message : "学习行动意图不合法",
				},
			},
		};
	}

	let profile;
	try {
		profile = await loadProfile(input.paths.learnerDataDir);
	} catch {
		return {
			ok: false,
			refusal: {
				status: 503,
				body: {
					error: "learner_unavailable",
					message: "学习档案暂不可用，本次消息没有发送；请稍后重试。",
					category: "learner-store",
				},
			},
		};
	}

	// E5.2-B1-Final F02: a targeted teaching turn needs the real ledger, because
	// the formal target is resolved with `require_trusted`. Reading it only when
	// the turn names a candidate keeps ordinary chat turns free of the extra IO.
	let events: readonly LearningEvent[] | undefined;
	if (intent.misconception_id) {
		try {
			events = await loadEvents(input.paths.learnerDataDir);
		} catch {
			return {
				ok: false,
				refusal: {
					status: 503,
					body: {
						error: "learner_unavailable",
						message: "学习账本暂不可用，无法确认本次教学目标；请稍后重试。",
						category: "learner-store",
					},
				},
			};
		}
	}

	const resolution = await resolveLearningAction({
		profile,
		courseStore: input.courseStore,
		...(events ? { events } : {}),
		now: new Date(),
	}, intent);
	if (resolution.status !== "ok") {
		return {
			ok: false,
			refusal: {
				status: 409,
				body: {
					error: "learning_action_invalid",
					code: resolution.code,
					message: resolution.message,
					category: "learner-store",
				},
			},
		};
	}

	let sessionCourseId: string | null = null;
	try {
		const context = await resolveCourseContext(input.courseStore, input.sessionId);
		sessionCourseId = context.status === "course" ? context.courseId : null;
	} catch {
		return {
			ok: false,
			refusal: {
				status: 503,
				body: {
					error: "course_unavailable",
					message: "课程归属数据暂不可用，本次消息没有发送；请稍后重试。",
					category: "courses",
				},
			},
		};
	}
	if (!actionSessionCourseMatches(resolution, sessionCourseId)) {
		return {
			ok: false,
			refusal: {
				status: 409,
				body: {
					error: "learning_action_course_mismatch",
					code: "session_course_mismatch",
					message: "这次学习属于另一门课程，不能在当前会话中继续。",
					category: "courses",
				},
			},
		};
	}

	return {
		ok: true,
		text: formatActionContextForModel(resolution),
		...(resolution.repair_target ? { target: resolution.repair_target } : {}),
	};
}
