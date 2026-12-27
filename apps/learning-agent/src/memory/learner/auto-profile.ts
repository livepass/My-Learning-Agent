import { isDerivedConceptId } from "../../shared/concept-id.js";
import { logger } from "../../logger.js";
import {
	UNCLASSIFIED_CONCEPT_ID,
	canonicalizeMisconceptionDescription,
	createMisconceptionId,
	resolveMisconceptionByDescription,
} from "./misconception-identity.js";
import type {
	KnowledgeState,
	LearnerPreferences,
	LearnerProfile,
	LearningEvent,
	LearningGoal,
	ManualStamp,
	Misconception,
	PreferenceManualField,
} from "./types.js";

function clamp01(value: number): number {
	return Math.max(0, Math.min(1, value));
}

function uniqueStrings(values: string[]): string[] {
	return Array.from(new Set(values.map((v) => v.trim()).filter(Boolean)));
}

/**
 * A human-managed field may only be overwritten by an event the human edit did
 * not already observe. `at_seq` comes from the ledger, never from a clock.
 */
function fieldWritable(stamp: ManualStamp | undefined, eventSeq: number): boolean {
	return !stamp || eventSeq > stamp.at_seq;
}

function normalizeIdPart(value: string): string {
	return value
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9._\-\u4e00-\u9fa5]+/g, "_")
		.replace(/^_+|_+$/g, "")
		.slice(0, 64);
}

function payloadString(event: LearningEvent, key: string): string | undefined {
	const value = event.payload[key];
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function eventText(event: LearningEvent): string {
	const parts: string[] = [];
	for (const value of Object.values(event.payload)) {
		if (typeof value === "string") parts.push(value);
		if (Array.isArray(value)) {
			parts.push(...value.filter((item): item is string => typeof item === "string"));
		}
	}
	if (event.context.goal_id) parts.push(event.context.goal_id);
	if (event.context.concept_ids) parts.push(...event.context.concept_ids);
	return parts.join(" ");
}

function hasArchiveIntent(text: string): boolean {
	return /不学|不学习|不再学习|放弃|停止学习|取消.*目标|归档|archive|archived|stop learning|quit/i.test(text);
}

/**
 * Words that express the archiving intent itself rather than the topic.
 * Stripped before keyword extraction so "不再学习" never becomes a keyword.
 */
const INTENT_WORDS =
	/不再学习|不想学习|不想学|不学习|不学|停止学习|放弃学习|放弃|停止|取消|归档|别再学|目标|学习|stop learning|quit learning|quit|archived?|drop|learn|learning/gi;

/**
 * Extract topic keywords from free text: latin tokens (length >= 2, so
 * "c++" / "ts" / "go" survive) and CJK bigrams (so "吉他入门" still matches
 * a goal titled "吉他"). A lone CJK character yields no bigrams, so it is
 * kept as a unigram — otherwise a single-char topic ("琴") could never match
 * anything. Returns lowercase keywords.
 */
function extractTopicKeywords(text: string): string[] {
	const cleaned = text.toLowerCase().replace(INTENT_WORDS, " ");
	const keywords: string[] = [];
	for (const match of cleaned.matchAll(/[a-z0-9][a-z0-9+#._-]*/g)) {
		if (match[0].length >= 2) keywords.push(match[0]);
	}
	for (const match of cleaned.matchAll(/[一-鿿]+/g)) {
		const run = match[0];
		if (run.length === 1) {
			keywords.push(run);
			continue;
		}
		for (let i = 0; i < run.length - 1; i++) keywords.push(run.slice(i, i + 2));
	}
	return keywords;
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Generic topic matcher: does the archive target mention anything the
 * haystack (goal title / concept id / domain) talks about? Replaces the
 * former hardcoded rust|c++|python|typescript regexes that silently failed
 * for every other topic.
 *
 * Matching rules: latin keywords of 3+ chars match as substrings ("rust" in
 * "rust-ownership"); 2-char tokens ("go", "ts") require a non-alphanumeric
 * boundary to avoid "go" matching "good habits". CJK bigrams match as
 * substrings.
 */
function topicKeywordsMatch(haystack: string, targetText: string): boolean {
	for (const keyword of extractTopicKeywords(targetText)) {
		if (/^[a-z0-9+#._-]+$/.test(keyword) && keyword.length === 2) {
			if (new RegExp(`(^|[^a-z0-9])${escapeRegExp(keyword)}([^a-z0-9]|$)`, "i").test(haystack)) return true;
			continue;
		}
		if (haystack.includes(keyword)) return true;
	}
	return false;
}

function targetMatchesGoal(goal: LearningGoal, targetText: string, targetGoalId?: string): boolean {
	const haystack = `${goal.goal_id} ${goal.title}`.toLowerCase();
	const target = targetText.toLowerCase();
	if (targetGoalId && goal.goal_id === targetGoalId) return true;
	// Empty id/title must never match — includes("") is always true.
	if (goal.goal_id && target.includes(goal.goal_id.toLowerCase())) return true;
	if (goal.title && target.includes(goal.title.toLowerCase())) return true;

	return topicKeywordsMatch(haystack, target);
}

function archiveMatchingGoals(
	profile: LearnerProfile,
	targetText: string,
	timestamp: string,
	eventSeq: number,
	targetGoalId?: string,
): { changed: boolean; blocked: boolean } {
	let changed = false;
	let matched = false;
	let applied = false;
	for (const goal of profile.goals) {
		if (!targetMatchesGoal(goal, targetText, targetGoalId)) continue;
		matched = true;
		// Archiving is one intent anchored on status: a human-owned status that
		// already observed this event blocks the whole archive, including the
		// priority reset that exists only to make the goal dormant.
		const canStatus = fieldWritable(goal.manual?.status, eventSeq);
		if (!canStatus) continue;
		applied = true;
		goal.status = "archived";
		if (fieldWritable(goal.manual?.priority, eventSeq)) goal.priority = 0;
		goal.updated_at = timestamp;
		changed = true;
	}
	return { changed, blocked: matched && !applied };
}

function targetMatchesKnowledge(state: KnowledgeState, targetText: string): boolean {
	const haystack = `${state.concept_id} ${state.concept_name} ${state.domain}`.toLowerCase();
	const target = targetText.toLowerCase();
	// Empty concept_id must never match — includes("") is always true.
	if (state.concept_id && target.includes(state.concept_id.toLowerCase())) return true;
	return topicKeywordsMatch(haystack, target);
}

function archiveMatchingKnowledge(profile: LearnerProfile, targetText: string): boolean {
	let changed = false;
	for (const state of profile.knowledge_states) {
		if (!targetMatchesKnowledge(state, targetText)) continue;
		const diagnosis = "相关学习目标已归档；除非用户重新提出该方向，否则不再主动安排该概念学习。";
		if (
			state.diagnosis !== diagnosis ||
			state.next_actions.length > 0 ||
			state.review_due_at !== undefined
		) {
			state.diagnosis = diagnosis;
			state.next_actions = [];
			delete state.review_due_at;
			changed = true;
		}
	}
	return changed;
}

function titleFromConceptId(conceptId: string): string {
	// Same rule as the projector: a hashed id is not a topic name.
	if (isDerivedConceptId(conceptId)) return conceptId;
	const last = conceptId.split(/[._/]/).filter(Boolean).at(-1) ?? conceptId;
	return last.replace(/[_-]+/g, " ");
}

function inferDomain(conceptId: string): string {
	const parts = conceptId.split(".");
	return parts.length > 1 ? parts.slice(0, -1).join(".") : "general";
}

function mapPreference(raw: string): Partial<LearnerPreferences> {
	const text = raw.trim();
	const lowered = text.toLowerCase();
	if (!text) return {};

	if (text.includes("避免") || lowered.startsWith("avoid")) {
		return { avoid: [text.replace(/^避免[:：]?\s*/, "")] };
	}
	if (lowered.includes("code") || text.includes("代码")) {
		return { explanation_style: ["code_first"] };
	}
	if (lowered.includes("example") || text.includes("例子") || text.includes("示例")) {
		return { explanation_style: ["example_first"] };
	}
	if (text.includes("理论") || lowered.includes("theory")) {
		return { explanation_style: ["theory_first"] };
	}
	if (text.includes("小步") || lowered.includes("small")) {
		return { practice_style: ["small_steps"] };
	}
	if (text.includes("即时") || text.includes("反馈") || lowered.includes("feedback")) {
		return { practice_style: ["immediate_feedback"], feedback_tone: ["encouraging"] };
	}
	if (text.includes("鼓励") || lowered.includes("encourag")) {
		return { feedback_tone: ["encouraging"] };
	}
	if (text.includes("苏格拉底") || lowered.includes("socratic")) {
		return { feedback_tone: ["socratic"] };
	}
	return {};
}

function ensureKnowledgeState(
	profile: LearnerProfile,
	conceptId: string,
	courseId?: string,
	conceptLabel?: string,
): KnowledgeState {
	let state = profile.knowledge_states.find((ks) => ks.concept_id === conceptId);
	if (state) {
		// E4.6: adopt the first real topic name the evidence carries, but never
		// overwrite a manual one. Mirrors `projection.ensureKnowledgeState`.
		const label = conceptLabel?.trim();
		const name = state.concept_name?.trim() ?? "";
		if (label && state.origin !== "manual" && (!name || name === state.concept_id || isDerivedConceptId(name))) {
			state.concept_name = label;
		}
		return state;
	}

	state = {
		concept_id: conceptId,
		concept_name: conceptLabel?.trim() || titleFromConceptId(conceptId),
		domain: inferDomain(conceptId),
		// Only the state's first evidence decides its course. A legacy state keeps
		// no course_id and is never adopted retroactively, so old evidence is not
		// rewritten into a course it was not recorded under.
		...(courseId ? { course_id: courseId } : {}),
		mastery: 0.05,
		confidence: 0.35,
		stability: 0.1,
		evidence_ids: [],
		diagnosis: "有学习接触记录，尚未形成稳定掌握度判断。",
		next_actions: ["继续通过讲解、练习或复盘补充证据。"],
		// Created from an event, so its numbers are reproducible from the ledger
		// and may be reset by a rebuild.
		origin: "derived",
	};
	profile.knowledge_states.push(state);
	return state;
}

/**
 * Fixed mastery increments per event type, applied only when an event carries
 * no explicit `derived_signals.mastery_delta`.
 *
 * E5.3-A-R2.4.2 P0-03: `exercise_attempt` deliberately has NO increment.
 * An attempt already becomes deterministic evidence through
 * `evidenceFromEvent`, and the authoritative score comes from the L1 evidence
 * projection (`record_learning_evidence` / the formal assessment adapter).
 * Awarding +0.03 here merely because a practice happened would (a) reward an
 * incorrect answer and (b) score the same answer twice when the formal
 * evidence record arrives. Keeping the attempt as an exposure/practice fact
 * preserves the official scoring rules, knowledge states and misconception
 * diagnosis; only the heuristic reward is removed.
 *
 * HONESTY NOTE: these are hand-tuned heuristics, not a calibrated model
 * (no forgetting curve, no item difficulty). `mastery` / `confidence` /
 * `stability` in the profile should be read as relative ordering signals
 * ("which concept needs review first"), never as probabilities.
 */
export const MASTERY_DELTAS: Partial<Record<LearningEvent["event_type"], number>> = {
	milestone_reached: 0.02,
	self_assessed: 0.01,
};

function updateKnowledgeFromEvent(profile: LearnerProfile, event: LearningEvent): boolean {
	const conceptIds = event.context.concept_ids ?? [];
	if (conceptIds.length === 0) return false;

	// Being shown an explanation is exposure, not evidence that the learner can
	// retrieve or apply the concept. Keep accepting mastery_delta on legacy
	// events for compatibility, but never let concept_explained promote mastery.
	const delta =
		event.event_type === "concept_explained"
			? 0
			: typeof event.derived_signals?.mastery_delta === "number"
				? event.derived_signals.mastery_delta
				: (MASTERY_DELTAS[event.event_type] ?? 0);

	// E5.3-A-R2.4.2: a structured learning event carries its trusted course
	// attribution on the event itself; evidence events keep theirs inside
	// `evidence`. Replay (including `rebuildLearnerProjection`) reads the same
	// field, so a state's ownership is reproducible from the ledger.
	const courseId = event.course_id ?? event.evidence?.course_id;
	let changed = false;
	for (const conceptId of conceptIds) {
		const state = ensureKnowledgeState(
			profile,
			conceptId,
			courseId,
			event.evidence?.concept_label,
		);
		const hasSeenEvidence = state.evidence_ids.includes(event.event_id);
		const eventIsNewer =
			!state.last_practiced_at || Date.parse(event.timestamp) >= Date.parse(state.last_practiced_at);
		if (!state.evidence_ids.includes(event.event_id)) {
			state.evidence_ids.push(event.event_id);
			changed = true;
		}

		if (delta !== 0 && !hasSeenEvidence) {
			state.mastery = clamp01(state.mastery + delta);
			state.confidence = clamp01(Math.max(state.confidence, 0.45) + Math.abs(delta) * 0.2);
			state.stability = clamp01(state.stability + Math.max(0, delta) * 0.15);
			changed = true;
		}

		if (eventIsNewer && state.last_practiced_at !== event.timestamp) {
			state.last_practiced_at = event.timestamp;
			changed = true;
		}
		if (eventIsNewer && (event.event_type === "exercise_attempt" || event.event_type === "concept_explained")) {
			const due = new Date(event.timestamp);
			due.setDate(due.getDate() + (state.mastery < 0.4 ? 1 : state.mastery < 0.75 ? 3 : 7));
			const nextReview = due.toISOString();
			if (state.review_due_at !== nextReview) {
				state.review_due_at = nextReview;
				changed = true;
			}
		}

		const topic =
			typeof event.payload.topic === "string"
				? event.payload.topic
				: typeof event.payload.concept === "string"
					? event.payload.concept
					: typeof event.payload.summary === "string"
						? event.payload.summary
				: undefined;
		if (topic && eventIsNewer) {
			const before = JSON.stringify({
				diagnosis: state.diagnosis,
				next_actions: state.next_actions,
			});
			state.diagnosis = `最近学习/讨论了「${topic}」，需要后续练习验证掌握度。`;
			state.next_actions = uniqueStrings([
				`用自己的话复述 ${state.concept_name} 的核心机制。`,
				`完成一个小练习来验证 ${state.concept_name} 的掌握情况。`,
				...state.next_actions,
			]).slice(0, 5);
			const after = JSON.stringify({
				diagnosis: state.diagnosis,
				next_actions: state.next_actions,
			});
			if (before !== after) changed = true;
		}
	}
	return changed;
}

function updateGoalFromEvent(
	profile: LearnerProfile,
	event: LearningEvent,
	options: ApplyLearningEventOptions,
): boolean {
	if (event.event_type !== "goal_declared") return false;
	const text = eventText(event);
	const rawGoal = payloadString(event, "goal");
	const previousGoal = payloadString(event, "previous_goal");
	const goalDescription = payloadString(event, "goal_description");
	const eventSeq = options.eventSeq ?? 0;
	let changed = false;

	if (previousGoal && hasArchiveIntent(text)) {
		const archived = archiveMatchingGoals(profile, previousGoal, event.timestamp, eventSeq);
		if (archived.changed) changed = true;
		if (!archived.blocked) changed = archiveMatchingKnowledge(profile, previousGoal) || changed;
	}

	if (hasArchiveIntent(text)) {
		const archiveTarget = goalDescription ?? previousGoal ?? rawGoal ?? text;
		const archived = archiveMatchingGoals(profile, archiveTarget, event.timestamp, eventSeq, event.context.goal_id);
		if (archived.changed) changed = true;
		if (!archived.blocked) changed = archiveMatchingKnowledge(profile, archiveTarget) || changed;
	}

	if (!rawGoal || hasArchiveIntent(rawGoal)) return changed;

	const goalId = event.context.goal_id ?? `goal_${normalizeIdPart(rawGoal)}`;
	const tombstone = options.deletedGoals?.[goalId];
	// A deleted goal stays deleted until a declaration newer than the deletion.
	if (tombstone && eventSeq <= tombstone.at_seq) return changed;

	const existing = profile.goals.find((g) => g.goal_id === goalId);
	const before = existing ? JSON.stringify(existing) : undefined;
	const goal: LearningGoal = existing ?? {
		goal_id: goalId,
		title: rawGoal,
		type: "skill",
		priority: 0.8,
		status: "active",
		success_criteria: [],
		source: "user_declared",
		updated_at: event.timestamp,
	};

	const canTitle = fieldWritable(goal.manual?.title, eventSeq);
	const canStatus = fieldWritable(goal.manual?.status, eventSeq);
	const canPriority = fieldWritable(goal.manual?.priority, eventSeq);
	if (canTitle) goal.title = rawGoal;
	if (canStatus) goal.status = "active";
	if (canPriority && goal.priority <= 0) goal.priority = 0.8;
	if (canTitle || canStatus || canPriority) goal.updated_at = event.timestamp;
	if (!existing) {
		if (!canTitle) goal.title = rawGoal;
		profile.goals.push(goal);
	}
	return changed || !existing || before !== JSON.stringify(goal);
}

/** Merge one preference list unless a newer human edit owns it. */
function mergePreferenceList(
	profile: LearnerProfile,
	field: PreferenceManualField,
	values: string[],
	eventSeq: number,
): boolean {
	if (values.length === 0) return false;
	if (!fieldWritable(profile.preferences.manual?.[field], eventSeq)) return false;
	const before = profile.preferences[field];
	const merged = uniqueStrings([...before, ...values]);
	if (merged.length === before.length && merged.every((value, index) => value === before[index])) return false;
	profile.preferences[field] = merged;
	return true;
}

function updatePreferencesFromEvent(profile: LearnerProfile, event: LearningEvent, options: ApplyLearningEventOptions): boolean {
	const candidates = [
		...(event.derived_signals?.preference_candidates ?? []),
		...(event.event_type === "preference_stated" && typeof event.payload.preference === "string"
			? [event.payload.preference]
			: []),
	];
	if (candidates.length === 0) return false;

	const eventSeq = options.eventSeq ?? 0;
	let changed = false;
	for (const candidate of candidates) {
		const partial = mapPreference(candidate);
		changed = mergePreferenceList(profile, "explanation_style", partial.explanation_style ?? [], eventSeq) || changed;
		changed = mergePreferenceList(profile, "practice_style", partial.practice_style ?? [], eventSeq) || changed;
		changed = mergePreferenceList(profile, "feedback_tone", partial.feedback_tone ?? [], eventSeq) || changed;
		changed = mergePreferenceList(profile, "avoid", partial.avoid ?? [], eventSeq) || changed;
	}
	return changed;
}

function updateMisconceptionsFromEvent(profile: LearnerProfile, event: LearningEvent): boolean {
	const candidates = event.derived_signals?.misconception_candidates ?? [];
	if (candidates.length === 0) return false;
	// A blank concept id is not an identity: keep the legacy `general` bucket
	// instead of creating `misc_v2_` under an empty concept.
	const contextConcept = event.context.concept_ids?.[0];
	const conceptId = typeof contextConcept === "string" && contextConcept.trim()
		? contextConcept.trim()
		: UNCLASSIFIED_CONCEPT_ID;
	let changed = false;
	for (const description of candidates) {
		const trimmed = description.trim();
		if (!trimmed) continue;
		const canonical = canonicalizeMisconceptionDescription(trimmed);
		if (!canonical) continue;

		// Match by (concept, full canonical description), never by id alone.
		// A record under another concept is a `foreign` match and must not be
		// extended with this event (E5.2-B0): that was the cross-concept merge.
		const resolution = resolveMisconceptionByDescription(profile, conceptId, trimmed);
		if (resolution.status === "ambiguous") {
			logger.warn({ conceptId, description: canonical }, "misconception candidate matches several records; left untouched");
			continue;
		}
		if (resolution.status === "resolved") {
			if (appendMisconceptionEvidence(resolution.misconception!, event)) changed = true;
			continue;
		}

		const id = createMisconceptionId(conceptId, canonical);
		const existing = profile.misconceptions.find((item) => item.misconception_id === id);
		if (existing) {
			// Same id but different identity can only come from a hash collision
			// or a hand-edited record: refuse instead of overwriting it.
			const sameIdentity = existing.concept_id === conceptId
				&& canonicalizeMisconceptionDescription(existing.description) === canonical;
			if (!sameIdentity) {
				logger.warn({ conceptId, id }, "misconception id points at a different identity; candidate skipped");
				continue;
			}
			if (appendMisconceptionEvidence(existing, event)) changed = true;
			continue;
		}

		profile.misconceptions.push({
			misconception_id: id,
			concept_id: conceptId,
			description: trimmed,
			status: "active",
			severity: 0.5,
			confidence: 0.4,
			first_seen_at: event.timestamp,
			last_seen_at: event.timestamp,
			evidence_ids: [event.event_id],
			// E5.2-B1: the server records what this record was created from, so a
			// later observation can never impersonate the creation source (S04).
			origin_event_id: event.event_id,
			repair_strategy: "",
		} satisfies Misconception);
		changed = true;
	}
	return changed;
}

/**
 * Attach a candidate event without touching status, severity, confidence,
 * repair strategy or manual stamps. A `repairing` record therefore stays
 * `repairing` when the same candidate appears again.
 *
 * A record that had no references at all was not created by any event, so the
 * first observation appended here is explicitly marked as *not* its origin.
 * Without that, `evidence_ids[0]` would start to look like a creation source.
 */
function appendMisconceptionEvidence(item: Misconception, event: LearningEvent): boolean {
	if (item.evidence_ids.includes(event.event_id)) return false;
	if (item.evidence_ids.length === 0 && item.origin_event_id === undefined) {
		item.origin_event_id = null;
	}
	item.evidence_ids.push(event.event_id);
	item.last_seen_at = event.timestamp;
	return true;
}

function appendSummary(profile: LearnerProfile, event: LearningEvent): boolean {
	const conceptIds = event.context.concept_ids ?? [];
	const label =
		typeof event.payload.topic === "string"
			? event.payload.topic
			: typeof event.payload.concept === "string"
				? event.payload.concept
				: typeof event.payload.goal === "string"
					? event.payload.goal
					: typeof event.payload.goal_description === "string"
						? event.payload.goal_description
						: conceptIds[0];

	if (!label) return false;

	const sentence = `最近记录：${label}（${event.event_type}，${event.timestamp.slice(0, 10)}）。`;
	if (profile.profile_summary.includes(sentence)) return false;

	const base = profile.profile_summary.trim();
	profile.profile_summary = base ? `${base}\n${sentence}` : sentence;
	const lines = profile.profile_summary.split("\n").filter(Boolean);
	profile.profile_summary = lines.slice(Math.max(0, lines.length - 8)).join("\n");
	return true;
}

export interface ApplyLearningEventOptions {
	updateSummary?: boolean;
	/** Ledger position of the event; manual stamps at or above it keep their value. */
	eventSeq?: number;
	/** Goal tombstones; replay must not resurrect a deleted goal. */
	deletedGoals?: Record<string, ManualStamp>;
}

export function learningEventSummarySentence(event: LearningEvent): string | undefined {
	const conceptIds = event.context.concept_ids ?? [];
	const label =
		typeof event.payload.topic === "string"
			? event.payload.topic
			: typeof event.payload.concept === "string"
				? event.payload.concept
				: typeof event.payload.goal === "string"
					? event.payload.goal
					: typeof event.payload.goal_description === "string"
						? event.payload.goal_description
						: conceptIds[0];

	if (!label) return undefined;
	return `最近记录：${label}（${event.event_type}，${event.timestamp.slice(0, 10)}）。`;
}

export function applyLearningEventToProfile(
	profile: LearnerProfile,
	event: LearningEvent,
	options: ApplyLearningEventOptions = {},
): boolean {
	let changed = false;
	changed = updateGoalFromEvent(profile, event, options) || changed;
	changed = updateKnowledgeFromEvent(profile, event) || changed;
	changed = updatePreferencesFromEvent(profile, event, options) || changed;
	changed = updateMisconceptionsFromEvent(profile, event) || changed;
	if (options.updateSummary ?? true) {
		changed = appendSummary(profile, event) || changed;
	}
	return changed;
}
