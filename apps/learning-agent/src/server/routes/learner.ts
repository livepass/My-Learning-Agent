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
