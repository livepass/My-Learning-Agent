import type { EffectiveCapabilities } from "../../shared/capabilities.js";
import { randomUUID } from "node:crypto";
import type { IncomingMessage as HttpReq, ServerResponse } from "node:http";
import {
	LearnerStoreError,
	getDiagnosisPolicy,
	loadEvents,
	loadProfile,
	mutateProfile,
} from "../../memory/learner/profile-store.js";
import type {
	KnowledgeState,
	LearnerPreferences,
	LearnerProfile,
	LearningGoal,
	Misconception,
} from "../../memory/learner/types.js";
import type { RuntimePaths } from "../../runtime.js";
import { nextManualStamp, withoutStaleClosureProposal } from "../../memory/learner/projection.js";
import { buildEffectiveEvidence } from "../../memory/learner/corrections.js";
import { canonicalizeMisconceptionDescription } from "../../memory/learner/misconception-identity.js";
import type { DiagnosisStatePolicy } from "../../shared/misconception-fold.js";
import { buildMisconceptionEvidenceView, closureProposalId } from "../../learning/misconception-evidence.js";
import {
	frozenCycleMatchesCurrent,
	repairCycleIdentityOf,
	revalidateRepairTarget,
} from "../../learning/repair-target.js";
import {
	describeRepairContinuation,
	REPAIR_CONTINUATION_RANK,
	type RepairContinuationAction,
} from "../../learning/repair-continuation.js";
import type { LearningRecordStore } from "../../learning/record-store.js";
import { readSessionArchiveFlagsStrictAsync } from "../session-archive-store.js";
import { logger } from "../../logger.js";
import { buildRecommendationSnapshot } from "../../learning/recommendations.js";
import {
	LearningActionIntentError,
	parseLearningActionIntent,
	resolveLearningAction,
} from "../../learning/action-context.js";
import type { CourseStore } from "../../courses/course-store.js";
import { json, matchRoute, readBody } from "../http-helpers.js";

export interface LearnerRouteContext {
	capabilities?: EffectiveCapabilities;
	paths: RuntimePaths;
	/**
	 * E5.2-B3-P4-R2 (P01): the per-session learning records, read-only here.
	 *
	 * The misconception card asks this domain where a repair can be continued,
	 * and the answer is the teaching invitation a completed teaching turn stored
	 * on one conversation. Optional so route tests that never touch learning
	 * records keep working; without it the query answers 503 instead of guessing.
	 */
	learningRecordStore?: LearningRecordStore;
	/**
	 * E5.1: the course store is the only authority for a recommendation's course
	 * title/status. Optional so route tests and deployments without the course
	 * domain still work; a course-owned concept then reports `course_unavailable`
	 * instead of guessing.
	 */
	courseStore?: CourseStore;
}

// ---------------------------------------------------------------------------
// Helpers moved verbatim from server.ts (P2 route split)
// ---------------------------------------------------------------------------

function clamp01(n: number): number {
	if (!Number.isFinite(n)) return 0;
	if (n < 0) return 0;
	if (n > 1) return 1;
	return n;
}

function normalizePreferences(input: Partial<LearnerPreferences>): LearnerPreferences {
	function arr(value: unknown): string[] {
		if (!Array.isArray(value)) return [];
		return value.filter((s): s is string => typeof s === "string" && s.trim().length > 0);
	}
	return {
		explanation_style: arr(input.explanation_style),
		practice_style: arr(input.practice_style),
		feedback_tone: arr(input.feedback_tone),
		avoid: arr(input.avoid),
	};
}

/**
 * Public error response: only the store's error code and the affected data
 * category, never a local path or user content.
 */
function sendStoreError(res: ServerResponse, err: unknown): boolean {
	if (!(err instanceof LearnerStoreError)) return false;
	const conflictCodes = new Set([
		"LEARNING_RECORD_CONFLICT",
		"HISTORY_IDENTITY_CONFLICT",
		"ATTEMPT_IDENTITY_MISMATCH",
		"CORRECTION_CONFLICT",
		"PROJECTION_CONFLICT",
		// E5.2-B0: an identity refusal is a client conflict, not an outage.
		"MISCONCEPTION_INVALID",
		"MISCONCEPTION_NOT_FOUND",
		"MISCONCEPTION_AMBIGUOUS",
		"MISCONCEPTION_OWNERSHIP_MISMATCH",
		"MISCONCEPTION_IDENTITY_CONFLICT",
		"MISCONCEPTION_COURSE_MISMATCH",
		"MISCONCEPTION_UNCLASSIFIED_TARGET",
		"MISCONCEPTION_SESSION_REQUIRED",
		"MISCONCEPTION_COURSE_REQUIRED",
		"MISCONCEPTION_SESSION_UNAVAILABLE",
		"MISCONCEPTION_SESSION_CHANGED",
		"MISCONCEPTION_PROVENANCE_UNTRUSTED",
		"MISCONCEPTION_PROVENANCE_CONFLICT",
		"MISCONCEPTION_COURSE_UNVERIFIED",
		"MISCONCEPTION_CONTEXT_MISSING",
		// E5.2-B1: an explicit profile update tried to write a server-owned field.
		"PROFILE_FIELD_PROTECTED",
	]);
	const status = conflictCodes.has(err.code) ? 409 : 503;
	json(res, status, { error: err.code, category: "learner-store" });
	return true;
}

/**
 * /api/learner/* route domain (L1 profile inspect/edit). Returns true when
 * the request was handled. Every mutation is a serialized read-modify-write
 * through the single owner, so two tabs cannot overwrite each other's fields.
 */
export async function handleLearnerRoutes(
	req: HttpReq,
	res: ServerResponse,
	method: string,
	url: string,
	ctx: LearnerRouteContext,
): Promise<boolean> {
	const { paths } = ctx;
	const dataDir = paths.learnerDataDir;

	try {
		// --- C4-B: read-only next-step recommendations ---
		// Pure decision layer: reads the L1 profile, evaluates it against the
		// server's instant, and returns a public snapshot. It never writes
		// evidence, never touches the B2 checkpoint and never calls a model.
		const parsedUrl = new URL(url, "http://localhost");
		if (method === "GET" && parsedUrl.pathname === "/api/learner/recommendations") {
			const rawLimit = parsedUrl.searchParams.get("limit");
			let limit = 3;
			if (rawLimit !== null) {
				if (!/^\d+$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 20) {
					json(res, 400, { error: "invalid_limit", message: "limit 必须是 1-20 的整数" });
					return true;
				}
				limit = Number(rawLimit);
			}
			const rawConceptId = parsedUrl.searchParams.get("concept_id");
			let conceptId: string | undefined;
			if (rawConceptId !== null) {
				const trimmed = rawConceptId.trim();
				// Same identifier shape the question request accepts; the client may
				// only name a concept, never supply its own state or mastery.
				if (!trimmed || trimmed.length > 128 || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(trimmed)) {
					json(res, 400, { error: "invalid_concept_id", message: "concept_id 不合法" });
					return true;
				}
				conceptId = trimmed;
			}
			const profile = await loadProfile(dataDir);
			json(res, 200, buildRecommendationSnapshot(profile, new Date(), {
				limit,
				...(conceptId ? { conceptId } : {}),
			}));
			return true;
		}

		// --- E5.1: resolve one recommendation-driven learning action ---
		// Read-only preparation for the confirmation screen. The rules are
		// re-evaluated at the server's instant and the course identity comes from
		// the stored knowledge state; the client's snapshot never becomes fact.
		// Nothing here writes evidence, creates a session or calls a model.
		if (method === "POST" && parsedUrl.pathname === "/api/learner/action-context") {
			let intent;
			try {
				intent = parseLearningActionIntent(await readBody(req));
			} catch (err) {
				json(res, 400, {
					error: "invalid_intent",
					message: err instanceof LearningActionIntentError ? err.message : "行动意图不合法",
				});
				return true;
			}
			const profile = await loadProfile(dataDir);
			const evaluatedAt = new Date();
			// E5.2-B1: qualifying a named misconception needs the ledger, but an
			// ordinary action must not pay for reading it.
			const events = intent.misconception_id ? await loadEvents(dataDir) : [];
			const resolution = await resolveLearningAction({
				profile,
				courseStore: ctx.courseStore,
				events,
				now: evaluatedAt,
			}, intent);
			json(res, 200, {
				...resolution,
				as_of: evaluatedAt.toISOString(),
				profile_version: profile.version,
			});
			return true;
		}

		// --- Learner profile API (L1) ---
		if (method === "GET" && url === "/api/learner/profile") {
			const profile = await loadProfile(dataDir);
			json(res, 200, profile);
			return true;
		}

		if (method === "PATCH" && url === "/api/learner/profile") {
			const body = await readBody(req) as Partial<LearnerProfile>;
			const profile = await mutateProfile(dataDir, (current) => {
				if (typeof body.profile_summary === "string") {
					current.profile_summary = body.profile_summary;
				}
				if (body.preferences && typeof body.preferences === "object") {
					const incoming = body.preferences as Partial<LearnerPreferences>;
					const manual = { ...(current.preferences.manual ?? {}) };
					for (const field of ["explanation_style", "practice_style", "feedback_tone", "avoid"] as const) {
						if (incoming[field] === undefined) continue;
						manual[field] = nextManualStamp(current);
					}
					current.preferences = { ...normalizePreferences(incoming), manual };
				}
				return true;
			});
			json(res, 200, profile);
			return true;
		}

		if (method === "POST" && url === "/api/learner/profile/goals") {
			const body = await readBody(req) as Partial<LearningGoal>;
			const goal: LearningGoal = {
				goal_id: `goal_${randomUUID().slice(0, 8)}`,
				title: typeof body.title === "string" ? body.title : "新目标",
				type: (body.type as LearningGoal["type"]) || "skill",
				priority: typeof body.priority === "number" ? body.priority : 0.5,
				status: (body.status as LearningGoal["status"]) || "active",
				success_criteria: Array.isArray(body.success_criteria) ? body.success_criteria.filter((s) => typeof s === "string") : [],
				source: "user_declared",
				updated_at: new Date().toISOString(),
			};
			await mutateProfile(dataDir, (profile) => {
				const manual = {
					title: nextManualStamp(profile),
					priority: nextManualStamp(profile),
					status: nextManualStamp(profile),
					success_criteria: nextManualStamp(profile),
				};
				profile.goals = [{ ...goal, manual }, ...profile.goals];
				return true;
			});
			json(res, 201, goal);
			return true;
		}

		const goalPatchMatch = matchRoute("PATCH", method, url, "/api/learner/profile/goals/:goalId");
		if (goalPatchMatch) {
			const body = await readBody(req) as Partial<LearningGoal>;
			let updated: LearningGoal | undefined;
			await mutateProfile(dataDir, (current) => {
				const index = current.goals.findIndex((g) => g.goal_id === goalPatchMatch.goalId);
				if (index < 0) return false;
				const goal = current.goals[index];
				const manual = { ...(goal.manual ?? {}) };
				// Only the fields this request actually changes become human-owned;
				// this keeps "edit status, later edit title" independently ordered.
				if (body.title !== undefined) manual.title = nextManualStamp(current);
				if (body.priority !== undefined) manual.priority = nextManualStamp(current);
				if (body.status !== undefined) manual.status = nextManualStamp(current);
				if (body.success_criteria !== undefined) manual.success_criteria = nextManualStamp(current);
				current.goals[index] = {
					...goal,
					title: typeof body.title === "string" ? body.title : goal.title,
					type: (body.type as LearningGoal["type"]) ?? goal.type,
					priority: typeof body.priority === "number" ? body.priority : goal.priority,
					status: (body.status as LearningGoal["status"]) ?? goal.status,
					success_criteria: Array.isArray(body.success_criteria)
						? body.success_criteria.filter((s) => typeof s === "string")
						: goal.success_criteria,
					updated_at: new Date().toISOString(),
					manual,
				};
				updated = current.goals[index];
				return true;
			});
			if (!updated) {
				json(res, 404, { error: "Goal not found" });
				return true;
			}
			json(res, 200, updated);
			return true;
		}

		const goalDeleteMatch = matchRoute("DELETE", method, url, "/api/learner/profile/goals/:goalId");
		if (goalDeleteMatch) {
			let found = false;
			await mutateProfile(dataDir, (current) => {
				const before = current.goals.length;
				current.goals = current.goals.filter((g) => g.goal_id !== goalDeleteMatch.goalId);
				found = current.goals.length !== before;
				if (!found) return false;
				// Tombstone: replaying an older declaration must not resurrect it.
				current.deleted_goals = {
					...current.deleted_goals,
					[goalDeleteMatch.goalId]: nextManualStamp(current),
				};
				return true;
			});
			if (!found) {
				json(res, 404, { error: "Goal not found" });
				return true;
			}
			json(res, 200, { deleted: true });
			return true;
		}

		const knowledgePatchMatch = matchRoute("PATCH", method, url, "/api/learner/profile/knowledge/:conceptId");
		if (knowledgePatchMatch) {
			const body = await readBody(req) as Partial<KnowledgeState>;
			let updated: KnowledgeState | undefined;
			await mutateProfile(dataDir, (current) => {
				const index = current.knowledge_states.findIndex((k) => k.concept_id === knowledgePatchMatch.conceptId);
				if (index < 0) return false;
				const state = current.knowledge_states[index];
				current.knowledge_states[index] = {
					...state,
					mastery: typeof body.mastery === "number" ? clamp01(body.mastery) : state.mastery,
					confidence: typeof body.confidence === "number" ? clamp01(body.confidence) : state.confidence,
					stability: typeof body.stability === "number" ? clamp01(body.stability) : state.stability,
					diagnosis: typeof body.diagnosis === "string" ? body.diagnosis : state.diagnosis,
					next_actions: Array.isArray(body.next_actions)
						? body.next_actions.filter((s) => typeof s === "string")
						: state.next_actions,
					origin: "manual",
				};
				updated = current.knowledge_states[index];
				return true;
			});
			if (!updated) {
				json(res, 404, { error: "Concept not found" });
				return true;
			}
			json(res, 200, updated);
			return true;
		}

		/**
		 * E5.2-B3-P4 — the compact evidence summary for every misconception.
		 *
		 * The profile page lists each record with its counted items and newest
		 * verdict, so it needs one read for the whole section rather than a request
		 * per row. Read-only; the detail rows stay behind the per-record route
		 * below, which is only opened on demand.
		 */
		if (method === "GET" && parsedUrl.pathname === "/api/learner/misconceptions/evidence") {
			let profile;
			let events;
			let policy: DiagnosisStatePolicy;
			try {
				[profile, events, policy] = await Promise.all([
					loadProfile(dataDir),
					loadEvents(dataDir),
					getDiagnosisPolicy(dataDir),
				]);
			} catch (err) {
				logger.warn({ err }, "misconception evidence summary: learner store unavailable");
				json(res, 503, { error: "learner_unavailable", message: "学习档案暂不可用，无法读取误区证据。" });
				return true;
			}
			const history = buildEffectiveEvidence(events).items;
			json(res, 200, {
				policy,
				items: profile.misconceptions.map((item) => {
					const view = buildMisconceptionEvidenceView(item, history, policy);
					return {
						misconception_id: view.misconception_id,
						concept_id: view.concept_id,
						description: item.description,
						status: view.status,
						proposed_resolved: view.proposed_resolved,
						// F01: the page echoes this back to confirm; without it the server
						// cannot tell one repair cycle's proposal from another.
						...(view.proposal_id ? { proposal_id: view.proposal_id } : {}),
						independent_item_count: view.independent_item_count,
						...(view.last_evidence_at ? { last_evidence_at: view.last_evidence_at } : {}),
						...(view.last_verdict ? { last_verdict: view.last_verdict } : {}),
						...(view.integrity_error_seq !== undefined
							? { integrity_error_seq: view.integrity_error_seq }
							: {}),
						manual_status: view.manual_status,
					};
				}),
			});
			return true;
		}

		/**
		 * E5.2-B3-P4 — the evidence behind one misconception, as the profile page
		 * explains it.
		 *
		 * Read-only and deliberately narrow: the fold's own classification of each
		 * diagnosis row, the distinct items it counted, the newest verdict, and the
		 * policy actually in force. It writes nothing and never calls a model, so a
		 * page can open it on every render.
		 */
		const misconceptionEvidenceMatch = matchRoute(
			"GET",
			method,
			url,
			"/api/learner/profile/misconceptions/:miscId/evidence",
		);
		if (misconceptionEvidenceMatch) {
			const scopeConcept = parsedUrl.searchParams.get("concept_id")?.trim() || undefined;
			let profile;
			let events;
			let policy: DiagnosisStatePolicy;
			try {
				[profile, events, policy] = await Promise.all([
					loadProfile(dataDir),
					loadEvents(dataDir),
					getDiagnosisPolicy(dataDir),
				]);
			} catch (err) {
				logger.warn({ err }, "misconception evidence: learner store unavailable");
				json(res, 503, { error: "learner_unavailable", message: "学习档案暂不可用，无法读取误区证据。" });
				return true;
			}
			const matches = profile.misconceptions.filter((item) => (
				item.misconception_id === misconceptionEvidenceMatch.miscId
				&& (!scopeConcept || item.concept_id === scopeConcept)
			));
			if (matches.length === 0) {
				json(res, 404, { error: "misconception_not_found", message: "这条误区已不存在。" });
				return true;
			}
			if (matches.length > 1) {
				json(res, 409, {
					error: "misconception_ambiguous",
					message: "同一编号下有多个误区，请指定知识点后再查看证据。",
					concept_ids: [...new Set(matches.map((item) => item.concept_id))],
				});
				return true;
			}
			const view = buildMisconceptionEvidenceView(matches[0], buildEffectiveEvidence(events).items, policy);
			json(res, 200, { ...view, description: matches[0].description });
			return true;
		}

		/**
		 * E5.2-B3-P4-R2 (P01) — can this misconception's repair be continued, and in
		 * which conversation?
		 *
		 * The first independent correct answer moves a record to `repairing`, which
		 * also turns that concept's recommendation into `practice` / `fragile_evidence`.
		 * The teaching entry then refuses the concept (`recommendation_changed`), so
		 * without this read a learner can never reach a *second* formal verification:
		 * the `active_misconception` card is gone and no new lesson can be started.
		 *
		 * The invitation a completed teaching turn already stored on its conversation
		 * is still valid, though. This route answers only "which conversation holds
		 * it", re-derived from persisted state on every read, so a refresh, a restart
		 * and a course switch all answer the same. It writes nothing, marks no session
		 * as chosen and calls no model: `POST /api/sessions/:id/learning/repair-target`
		 * still re-checks session, course, target identity and profile provenance
		 * before a question can exist.
		 *
		 * An `unavailable` answer carries a stable reason code; the page translates it
		 * and never invents its own explanation.
		 */
		const repairContinuationMatch = matchRoute(
			"GET",
			method,
			url,
			"/api/learner/misconceptions/:miscId/repair-continuation",
		);
		if (repairContinuationMatch) {
			const canReadRecords = ctx.learningRecordStore;
			if (!canReadRecords) {
				json(res, 503, { error: "learning_unavailable", message: "学习记录暂不可用，无法确认继续验证的入口。" });
				return true;
			}
			const scopeConcept = parsedUrl.searchParams.get("concept_id")?.trim() || undefined;
			let profile;
			let events;
			let policy: DiagnosisStatePolicy;
			try {
				[profile, events, policy] = await Promise.all([
					loadProfile(dataDir),
					loadEvents(dataDir),
					getDiagnosisPolicy(dataDir),
				]);
			} catch (err) {
				logger.warn({ err }, "repair continuation: learner store unavailable");
				json(res, 503, { error: "learner_unavailable", message: "学习档案暂不可用，无法确认继续验证的入口。" });
				return true;
			}
			const matches = profile.misconceptions.filter((item) => (
				item.misconception_id === repairContinuationMatch.miscId
				&& (!scopeConcept || item.concept_id === scopeConcept)
			));
			if (matches.length === 0) {
				json(res, 404, { error: "misconception_not_found", message: "这条误区已不存在。" });
				return true;
			}
			if (matches.length > 1) {
				json(res, 409, {
					error: "misconception_ambiguous",
					message: "同一编号下有多个误区，请指定知识点后再继续验证。",
					concept_ids: [...new Set(matches.map((item) => item.concept_id))],
				});
				return true;
			}
			const item = matches[0];
			const view = buildMisconceptionEvidenceView(item, buildEffectiveEvidence(events).items, policy);
			const unavailable = (reason: string, message: string): void => {
				json(res, 200, {
					misconception_id: item.misconception_id,
					concept_id: item.concept_id,
					description: item.description,
					status: item.status,
					policy,
					independent_item_count: view.independent_item_count,
					availability: "unavailable",
					reason,
					message,
				});
			};
			// P03：策略关闭时证据只被记录、状态不会推进，继续出题既不会改变这条误区，
			// 也不该被页面当成可用入口。与证据摘要里的 policy 字段同源，前后端答案一致。
			if (policy === "off") {
				unavailable("policy_off", "当前没有开启自动诊断策略：继续出题不会推进这条误区，请先在设置里开启诊断策略。");
				return true;
			}
			// Only a live record that still lacks independent evidence qualifies. A
			// record the evidence already supports (or a frozen one) must not invite
			// another question: that would ask the learner to prove something settled.
			if (item.status !== "repairing") {
				unavailable("not_repairing", "这条误区当前不处于修复中，没有可继续的针对性验证。");
				return true;
			}
			if (view.integrity_error_seq !== undefined) {
				unavailable("integrity_blocked", "这条误区的诊断历史存在完整性错误，系统已停止推进。");
				return true;
			}
			if (view.proposal_id) {
				unavailable("proposal_pending", "证据已经支持修复，请先处理这条关闭建议。");
				return true;
			}
			if (view.independent_item_count >= 2) {
				unavailable("evidence_sufficient", "这个修复周期已经计入两道不同的独立正确题。");
				return true;
			}
			const knowledge = profile.knowledge_states.find((state) => state?.concept_id === item.concept_id);
			const courseId = typeof knowledge?.course_id === "string" ? knowledge.course_id.trim() : "";
			if (!courseId) {
				unavailable("course_missing", "这条误区没有可验证的课程归属，无法继续正式验证。");
				return true;
			}
			if (!ctx.courseStore) {
				unavailable("course_unavailable", "课程数据暂不可用，无法确认继续验证的入口。");
				return true;
			}
			let course;
			try {
				course = await ctx.courseStore.getCourse(courseId);
			} catch {
				course = undefined;
			}
			if (!course) {
				unavailable("course_missing", "这条误区所属的课程已不存在。");
				return true;
			}
			if (course.status !== "in_progress") {
				unavailable("course_not_active", "课程当前不可写入，恢复课程后才能继续验证。");
				return true;
			}
			let bindings;
			try {
				bindings = await ctx.courseStore.listSessionBindings(courseId);
			} catch {
				unavailable("course_unavailable", "课程数据暂不可用，无法确认继续验证的入口。");
				return true;
			}
			interface ContinuationCandidate {
				sessionId: string;
				offerId: string;
				description: string;
				completedAt: string;
				action: RepairContinuationAction;
				questionId?: string;
				questionVersion?: string;
				attemptStage?: string;
			}
			const candidates: ContinuationCandidate[] = [];
			let sawArchivedInvitation = false;
			let sawUnverifiableSession = false;
			let sawStaleCycle = false;
			// P02：这条误区此刻的修复周期身份。目标负证据与人工改状态都会开启新周期，
			// 两者的身份都由各自的所有者写入（折叠的 cycle_started_by_seq、人工状态
			// 戳的 edit），不依赖墙上时钟，所以时钟偏差或同秒编辑都不会让旧周期的
			// 邀请看起来仍然有效。
			const currentCycle = repairCycleIdentityOf(item);
			// P03：归档状态每次请求只读一次，仍由 `sessions/archives.json` 的所有者读。
			// 只有「文件缺失」（首次运行）与「正常读取」能推出「未归档」；损坏或读不到
			// 都是未知——此时任何邀请都不能被宣布为可用，页面会拿到 session_unavailable。
			const archiveRead = await readSessionArchiveFlagsStrictAsync(paths.dataDir);
			if (archiveRead.status === "corrupt" || archiveRead.status === "unreadable") {
				unavailable("session_unavailable", "暂时无法确认这份验证邀请所在的会话是否可用，请稍后重试。");
				return true;
			}
			const archivedFlags = archiveRead.status === "ok" ? archiveRead.flags : {};
			for (const binding of bindings) {
				const sessionId = binding.session_id;
				if (!sessionId) continue;
				const archived = archivedFlags[sessionId] === true;
				let record;
				try {
					record = await canReadRecords.get(sessionId);
				} catch {
					sawUnverifiableSession = true;
					continue;
				}
				if (!record) continue;
				const offer = record.teaching_offer;
				if (!offer) continue;
				// The invitation must be about this exact record and this course; a
				// lesson about a sibling misconception never authorises this one.
				if (offer.misconception_id !== item.misconception_id
					|| offer.concept_id !== item.concept_id
					|| offer.course_id !== courseId) continue;
				if (archived) {
					sawArchivedInvitation = true;
					continue;
				}
				const completedAt = offer.teaching_completed_at ?? offer.confirmed_at;
				// P02 / F02：邀请在创建时冻结了它所属的修复周期。周期一旦重启（目标负
				// 证据或人工改状态），旧邀请就不再属于当前周期——误区编号没变，但计入
				// 的独立正确项已经清零。判断只用两处所有者写入的逻辑序号，不看时钟。
				//
				// 没有 `cycle` 的是 R2 之前写入的历史邀请：它无法证明自己属于哪一轮。
				// 只有当前记录确实从未重启过周期（两个逻辑序号都为 null）时才继续可用；
				// 一旦人工重置过状态或目标负证据重启过周期，就必须重新做一次针对性教学。
				// 规则与 `revalidateRepairTarget` 共用同一个函数，读取、接受、出题、提交
				// 四处不会各说各话。
				if (!frozenCycleMatchesCurrent(currentCycle, offer.cycle)) {
					sawStaleCycle = true;
					continue;
				}
				// Re-resolve against the live profile: a record that became `resolved`,
				// changed its description or lost its course stops answering here even
				// though the stored invitation still exists.
				const rechecked = revalidateRepairTarget({
					profile,
					events,
					offer,
					course_id: courseId,
					now: new Date(),
				});
				if (rechecked.status === "refused") continue;
				// 检查点分类：只读判断，不新增状态机。邀请有效只说明这次修复仍然成立，
				// 能不能马上出题由会话自己的检查点决定（与 canCommitNextQuestion 同源）。
				const span = describeRepairContinuation(record, item.misconception_id);
				candidates.push({
					sessionId,
					offerId: offer.offer_id,
					description: rechecked.target.description,
					completedAt,
					action: span.action,
					...(span.question_id ? { questionId: span.question_id } : {}),
					...(span.question_version ? { questionVersion: span.question_version } : {}),
					...(span.attempt_stage ? { attemptStage: span.attempt_stage } : {}),
				});
			}
			if (candidates.length === 0) {
				if (sawStaleCycle) {
					unavailable("invitation_stale_cycle", "原来的教学邀请属于上一个修复周期，已不再适用；请重新进行一次针对性教学。");
				} else if (sawArchivedInvitation) {
					unavailable("invitation_unavailable", "这份验证邀请所在的会话已归档，恢复会话后才能继续；否则请重新进行针对性教学。");
				} else if (sawUnverifiableSession) {
					unavailable("session_unavailable", "暂时无法确认这份验证邀请所在的会话是否可用，请稍后重试。");
				} else {
					unavailable("no_invitation", "没有找到仍然有效的教学邀请，请重新进行针对性教学。");
				}
				return true;
			}
			// 正在进行的步骤优先于新出题；同一优先级内新的一次教学优先，会话编号兜底，
			// 保证两次读取同一状态不会指向不同会话。
			candidates.sort((a, b) => {
				const rank = REPAIR_CONTINUATION_RANK[a.action] - REPAIR_CONTINUATION_RANK[b.action];
				if (rank !== 0) return rank;
				if (a.completedAt !== b.completedAt) return a.completedAt < b.completedAt ? 1 : -1;
				return a.sessionId < b.sessionId ? 1 : -1;
			});
			const chosen = candidates[0];
			if (chosen.action === "session_paused") {
				unavailable("session_paused", "这份验证邀请所在的会话已暂停或已完成，恢复会话后才能继续验证。");
				return true;
			}
			json(res, 200, {
				misconception_id: item.misconception_id,
				concept_id: item.concept_id,
				description: item.description,
				status: item.status,
				policy,
				independent_item_count: view.independent_item_count,
				availability: "available",
				reason: "teaching_invitation",
				course_id: courseId,
				session_id: chosen.sessionId,
				offer_id: chosen.offerId,
				target_description: chosen.description,
				teaching_completed_at: chosen.completedAt,
				action: chosen.action,
				...(chosen.questionId ? { question_id: chosen.questionId } : {}),
				...(chosen.questionVersion ? { question_version: chosen.questionVersion } : {}),
				...(chosen.attemptStage ? { attempt_stage: chosen.attemptStage } : {}),
			});
			return true;
		}

		/**
		 * E5.2-B3-P4 — the learner confirms a closure the fold proposed.
		 *
		 * The only write this feature adds, and it goes through the existing
		 * profile owner: `mutateProfile` + `nextManualStamp` is the same manual
		 * status path the profile editor uses, so there is still one writer and one
		 * stamping rule.
		 *
		 * E5.2-B3-P4-R1 (F01/F02) tightened the precondition: the request must carry
		 * the identity of the proposal the page was looking at, and the server
		 * recomputes it from the stored record inside the write boundary. Without
		 * that, a page opened in cycle 1 could close the record using a proposal
		 * from cycle 2 — the evidence the learner actually read would no longer be
		 * the evidence being confirmed. A frozen fold (integrity error) has no
		 * confirmable proposal at all, so it is refused here too: hiding the button
		 * in the page is not the guarantee.
		 */
		const misconceptionConfirmMatch = matchRoute(
			"POST",
			method,
			url,
			"/api/learner/profile/misconceptions/:miscId/confirm-closure",
		);
		if (misconceptionConfirmMatch) {
			const body = await readBody(req) as {
				concept_id?: unknown;
				description?: unknown;
				proposal_id?: unknown;
			};
			const conceptId = typeof body.concept_id === "string" ? body.concept_id.trim() : "";
			if (!conceptId) {
				json(res, 400, { error: "invalid_request", message: "确认关闭需要指定知识点。" });
				return true;
			}
			// F01: the proposal the page read is part of the request. Without it the
			// server could only ask "does a proposal exist right now", which is what
			// let a page opened in one repair cycle close the record using another
			// cycle's evidence.
			const expectedProposalId = typeof body.proposal_id === "string" ? body.proposal_id.trim() : "";
			if (!expectedProposalId) {
				json(res, 400, {
					error: "invalid_request",
					message: "确认关闭需要当前关闭建议的标识，请刷新页面后重新确认。",
				});
				return true;
			}
			const expectedDescription = typeof body.description === "string"
				? canonicalizeMisconceptionDescription(body.description)
				: "";
			type Outcome =
				| "ok"
				| "not_found"
				| "ambiguous"
				| "not_proposed"
				| "stale_proposal"
				| "identity_changed"
				| "already_closed";
			let outcome: Outcome = "not_found";
			let ambiguousConcepts: string[] = [];
			let updated: Misconception | undefined;
			let changed = false;
			try {
				await mutateProfile(dataDir, (current) => {
					const candidates = current.misconceptions.filter((item) => (
						item.misconception_id === misconceptionConfirmMatch.miscId
						&& item.concept_id === conceptId
					));
					if (candidates.length === 0) return false;
					if (candidates.length > 1) {
						outcome = "ambiguous";
						ambiguousConcepts = [...new Set(candidates.map((item) => item.concept_id))];
						return false;
					}
					const item = candidates[0];
					// The page confirmed a specific record. If the description moved,
					// the learner was looking at another statement and the click does
					// not apply to this one.
					if (expectedDescription
						&& canonicalizeMisconceptionDescription(item.description) !== expectedDescription) {
						outcome = "identity_changed";
						return false;
					}
					if (item.status === "resolved") {
						// Someone (this page by double click, or another tab) already
						// closed it. Idempotent, and no second stamp is written.
						outcome = "already_closed";
						updated = item;
						return false;
					}
					// F02: a fold frozen on an integrity error has no proposal it can
					// stand behind, even when one was recorded before the break.
					const currentProposalId = closureProposalId(item);
					if (item.status !== "repairing" || currentProposalId === null) {
						outcome = "not_proposed";
						return false;
					}
					// F01: the identity the page echoed must be the one the stored record
					// still carries. Recomputed here, inside the write lock, so a proposal
					// that moved after the page read it is refused.
					if (currentProposalId !== expectedProposalId) {
						outcome = "stale_proposal";
						return false;
					}
					const manual = { ...(item.manual ?? {}) };
					manual.status = nextManualStamp(current);
					const next = withoutStaleClosureProposal({
						...item,
						status: "resolved",
						manual,
						// The human's decision is the latest fact about this record; the
						// timestamp states when it was taken, not when evidence arrived.
						last_seen_at: new Date().toISOString(),
					});
					current.misconceptions[current.misconceptions.indexOf(item)] = next;
					updated = next;
					outcome = "ok";
					changed = true;
					return true;
				});
			} catch (err) {
				if (sendStoreError(res, err)) return true;
				throw err;
			}
			if (outcome === "not_found") {
				json(res, 404, { error: "misconception_not_found", message: "这条误区已不存在。" });
				return true;
			}
			if (outcome === "ambiguous") {
				json(res, 409, { error: "misconception_ambiguous", concept_ids: ambiguousConcepts });
				return true;
			}
			if (outcome === "identity_changed") {
				json(res, 409, {
					error: "misconception_identity_changed",
					message: "这条误区的描述已经变化，请刷新后再确认。",
				});
				return true;
			}
			if (outcome === "stale_proposal") {
				json(res, 409, {
					error: "closure_proposal_stale",
					message: "这条误区的修复建议已经更新，请查看最新证据后重新确认。",
				});
				return true;
			}
			if (outcome === "not_proposed") {
				json(res, 409, {
					error: "closure_not_supported",
					message: "当前证据不再支持关闭这条误区，本次确认没有写入。",
				});
				return true;
			}
			json(res, 200, { changed, misconception: updated });
			return true;
		}

		const misconceptionPatchMatch = matchRoute("PATCH", method, url, "/api/learner/profile/misconceptions/:miscId");
		if (misconceptionPatchMatch) {
			const body = await readBody(req) as Partial<Misconception>;
			// E5.2-B0: an id alone is not an identity. `?concept_id=` disambiguates
			// historical duplicate ids; a profile that still holds two records for
			// one id is refused instead of editing the first one by accident.
			const scopeConcept = new URL(url, "http://localhost").searchParams.get("concept_id")?.trim() || undefined;
			let outcome: "ok" | "not_found" | "ambiguous" | "concept_mismatch" = "not_found";
			let ambiguousConcepts: string[] = [];
			let updated: Misconception | undefined;
			await mutateProfile(dataDir, (current) => {
				const candidates = current.misconceptions.filter((item) => (
					item.misconception_id === misconceptionPatchMatch.miscId
					&& (!scopeConcept || item.concept_id === scopeConcept)
				));
				if (candidates.length === 0) return false;
				if (candidates.length > 1) {
					outcome = "ambiguous";
					ambiguousConcepts = [...new Set(candidates.map((item) => item.concept_id))];
					return false;
				}
				const item = candidates[0];
				if (typeof body.concept_id === "string" && body.concept_id.trim() && body.concept_id !== item.concept_id) {
					outcome = "concept_mismatch";
					return false;
				}
				const index = current.misconceptions.indexOf(item);
				const manual = { ...(item.manual ?? {}) };
				if (body.status !== undefined) manual.status = nextManualStamp(current);
				if (body.severity !== undefined) manual.severity = nextManualStamp(current);
				if (body.repair_strategy !== undefined) manual.repair_strategy = nextManualStamp(current);
				// E5.2-B3-P3 (P02): the human just wrote this record, so a closure the
				// fold had only proposed is stale. Same helper as the explicit profile
				// updater, so the two write paths cannot disagree.
				const next = withoutStaleClosureProposal({
					...item,
					status: (body.status as Misconception["status"]) ?? item.status,
					severity: typeof body.severity === "number" ? clamp01(body.severity) : item.severity,
					repair_strategy: typeof body.repair_strategy === "string" ? body.repair_strategy : item.repair_strategy,
					last_seen_at: new Date().toISOString(),
					manual,
				});
				current.misconceptions[index] = next;
				updated = next;
				outcome = "ok";
				return true;
			});
			if (outcome === "not_found") {
				json(res, 404, { error: "Misconception not found" });
				return true;
			}
			if (outcome === "ambiguous") {
				json(res, 409, { error: "misconception_ambiguous", concept_ids: ambiguousConcepts });
				return true;
			}
			if (outcome === "concept_mismatch") {
				json(res, 409, { error: "misconception_concept_mismatch" });
				return true;
			}
			json(res, 200, updated);
			return true;
		}

		return false;
	} catch (err) {
		if (sendStoreError(res, err)) return true;
		throw err;
	}
}
