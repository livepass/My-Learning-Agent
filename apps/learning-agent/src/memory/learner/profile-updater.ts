import type {
	LearnerProfile,
	LearningGoal,
	KnowledgeState,
	Misconception,
	LearnerPreferences,
	ManualStamp,
	GoalManualField,
	PreferenceManualField,
	MisconceptionManualField,
} from "./types.js";
import { mutateProfile, LearnerStoreError } from "./profile-store.js";
import { nextManualStamp, withoutStaleClosureProposal } from "./projection.js";
import { assertMisconceptionUpdateAllowed, mergeMisconceptionRecords } from "./misconception-identity.js";

/**
 * Describes a partial update to the learner profile.
 * Array fields are merged by ID; simple fields are overwritten.
 */
export interface ProfileUpdate {
	goals?: LearningGoal[];
	knowledge_states?: KnowledgeState[];
	misconceptions?: Misconception[];
	preferences?: Partial<LearnerPreferences>;
	profile_summary?: string;
}

export interface ProfilePatch {
	concept_id?: string;
	concept_name?: string;
	domain?: string;
	mastery_delta?: number;
	mastery?: number;
	confidence?: number;
	stability_delta?: number;
	diagnosis?: string;
	next_actions_append?: string[];
	evidence_ids_append?: string[];
	last_practiced_at?: string;
	review_due_at?: string;
	preferences_append?: Partial<LearnerPreferences>;
	profile_summary_append?: string;
}

const GOAL_FIELDS: GoalManualField[] = ["title", "priority", "status", "success_criteria"];
const PREFERENCE_FIELDS: PreferenceManualField[] = ["explanation_style", "practice_style", "feedback_tone", "avoid"];
const MISCONCEPTION_FIELDS: MisconceptionManualField[] = ["status", "severity", "repair_strategy"];

function clamp01(value: number): number {
	return Math.max(0, Math.min(1, value));
}

/**
 * E5.2-B1 S06: the course attribution of a knowledge state is server-owned.
 *
 * It is written only when the concept's first evidence is recorded under a
 * course-bound session (E4.1a). Letting an explicit profile update set it would
 * let a model declare that a misconception belongs to a course it was never
 * taught in — which is exactly what the authoritative target resolver reads.
 *
 * An omitted field means "unchanged" and keeps the stored value; a claim that
 * differs from it is refused.
 */
function preserveKnowledgeStateCourse(existing: readonly KnowledgeState[], state: KnowledgeState): KnowledgeState {
	const stored = existing.find((item) => item.concept_id === state.concept_id);
	const storedCourse = typeof stored?.course_id === "string" ? stored.course_id.trim() : "";
	const claimed = typeof state.course_id === "string" ? state.course_id.trim() : "";
	if (!stored) {
		if (claimed) {
			throw new LearnerStoreError(
				"PROFILE_FIELD_PROTECTED",
				"新增知识点不能自带课程归属，课程归属只能来自课程绑定会话下的学习证据",
			);
		}
		return state;
	}
	if (claimed && claimed !== storedCourse) {
		throw new LearnerStoreError("PROFILE_FIELD_PROTECTED", "知识点的课程归属由服务端维护，不能用画像更新改写");
	}
	return storedCourse ? { ...state, course_id: storedCourse } : state;
}

function uniqueStrings(values: string[]): string[] {
	return Array.from(new Set(values.map((v) => v.trim()).filter(Boolean)));
}

/** Merge an array of items by ID field. */
function mergeById<T>(
	existing: T[],
	incoming: T[],
	idField: keyof T,
): T[] {
	const result = [...existing];
	for (const item of incoming) {
		const idx = result.findIndex((e) => e[idField] === item[idField]);
		if (idx >= 0) {
			result[idx] = item;
		} else {
			result.push(item);
		}
	}
	return result;
}

/** Stamp every protected field of an explicit API write, in field order. */
function stampFields<K extends string>(profile: LearnerProfile, fields: readonly K[]): Partial<Record<K, ManualStamp>> {
	const stamps: Partial<Record<K, ManualStamp>> = {};
	for (const field of fields) stamps[field] = nextManualStamp(profile);
	return stamps;
}

function markGoalManual(profile: LearnerProfile, goal: LearningGoal): LearningGoal {
	return { ...goal, manual: { ...(goal.manual ?? {}), ...stampFields(profile, GOAL_FIELDS) } };
}

function markMisconceptionManual(profile: LearnerProfile, item: Misconception): Misconception {
	// E5.2-B3-P3 (P02): an explicit write is the human decision; a closure the
	// fold had merely proposed is stale from that moment on.
	return withoutStaleClosureProposal({
		...item,
		manual: { ...(item.manual ?? {}), ...stampFields(profile, MISCONCEPTION_FIELDS) },
	});
}

function markPreferencesManual(
	profile: LearnerProfile,
	preferences: LearnerPreferences,
	fields: PreferenceManualField[],
): LearnerPreferences {
	return { ...preferences, manual: { ...(preferences.manual ?? {}), ...stampFields(profile, fields) } };
}

/**
 * Explicit API/tool writes are user-owned values: they become the trusted
 * baseline for later evidence projection and are not reset by a rebuild.
 */
export async function updateProfile(dataDir: string, update: ProfileUpdate): Promise<LearnerProfile> {
	return mutateProfile(dataDir, (profile) => {
		if (update.goals) {
			profile.goals = mergeById<LearningGoal>(
				profile.goals,
				update.goals.map((goal) => markGoalManual(profile, goal)),
				"goal_id",
			);
		}

		if (update.knowledge_states) {
			const stamped = update.knowledge_states.map((state) => {
				// E5.2-B1: the course attribution stays exactly what the server
				// recorded; an omitted field is "unchanged", never "clear it".
				const preserved = preserveKnowledgeStateCourse(profile.knowledge_states, state);
				return {
					...preserved,
					origin: "manual" as const,
					provenance_unknown: preserved.evidence_ids.length === 0 ? true : preserved.provenance_unknown,
				};
			});
			profile.knowledge_states = mergeById<KnowledgeState>(profile.knowledge_states, stamped, "concept_id");
		}

		if (update.misconceptions) {
			// E5.2-B3-P1: the fold cursor is derived state. An incoming record that
			// omits it must not erase the stored one, or the next projection would
			// refold a history the status already reflects.
			//
			// It is also not a field a caller may *set*: a manual edit names a
			// status, and the fold derives the cursor from the ledger. An incoming
			// cursor is therefore dropped unless it is the stored one.
			const withCursor = update.misconceptions.map((item) => {
				const stored = profile.misconceptions.find((record) => record.misconception_id === item.misconception_id);
				const { diagnosis_state: _ignored, ...rest } = item;
				return stored?.diagnosis_state ? { ...rest, diagnosis_state: stored.diagnosis_state } : rest;
			});
			const incoming = withCursor.map((item) => markMisconceptionManual(profile, item));
			// `mergeMisconceptionRecords` replaces by id; the guard validates the
			// same merge result before anything is assigned, so a rejected batch
			// leaves the profile untouched (E5.2-B0-Closure C02). A versioned id
			// may not keep its id while its description changes, and the final
			// set may not gain a same-concept-same-description collision.
			assertMisconceptionUpdateAllowed(profile.misconceptions, incoming);
			profile.misconceptions = mergeMisconceptionRecords(profile.misconceptions, incoming);
		}

		if (update.preferences) {
			const fields = PREFERENCE_FIELDS.filter((field) => update.preferences?.[field] !== undefined);
			profile.preferences = markPreferencesManual(
				profile,
				{ ...profile.preferences, ...update.preferences },
				fields,
			);
		}

		if (update.profile_summary !== undefined) {
			profile.profile_summary = update.profile_summary;
		}
		return true;
	});
}

export async function patchProfile(dataDir: string, patch: ProfilePatch): Promise<LearnerProfile> {
	return mutateProfile(dataDir, (profile) => {
		if (patch.concept_id) {
			let state = profile.knowledge_states.find((ks) => ks.concept_id === patch.concept_id);
			if (!state) {
				state = {
					concept_id: patch.concept_id,
					concept_name: patch.concept_name ?? patch.concept_id,
					domain: patch.domain ?? "general",
					mastery: 0.05,
					confidence: 0.35,
					stability: 0.1,
					evidence_ids: [],
					diagnosis: "有学习接触记录，尚未形成稳定掌握度判断。",
					next_actions: [],
					origin: "manual",
					provenance_unknown: true,
				};
				profile.knowledge_states.push(state);
			}

			if (patch.concept_name) state.concept_name = patch.concept_name;
			if (patch.domain) state.domain = patch.domain;
			if (typeof patch.mastery === "number") state.mastery = clamp01(patch.mastery);
			if (typeof patch.mastery_delta === "number") state.mastery = clamp01(state.mastery + patch.mastery_delta);
			if (typeof patch.confidence === "number") state.confidence = clamp01(patch.confidence);
			if (typeof patch.stability_delta === "number") state.stability = clamp01(state.stability + patch.stability_delta);
			if (patch.diagnosis) state.diagnosis = patch.diagnosis;
			if (patch.next_actions_append) {
				state.next_actions = uniqueStrings([...state.next_actions, ...patch.next_actions_append]).slice(0, 8);
			}
			if (patch.evidence_ids_append) {
				state.evidence_ids = uniqueStrings([...state.evidence_ids, ...patch.evidence_ids_append]);
			}
			if (patch.last_practiced_at) state.last_practiced_at = patch.last_practiced_at;
			if (patch.review_due_at) state.review_due_at = patch.review_due_at;
			state.origin = "manual";
			if (state.evidence_ids.length === 0) state.provenance_unknown = true;
		}

		if (patch.preferences_append) {
			const fields = PREFERENCE_FIELDS.filter((field) => patch.preferences_append?.[field] !== undefined);
			profile.preferences = markPreferencesManual(
				profile,
				{
					explanation_style: uniqueStrings([
						...profile.preferences.explanation_style,
						...(patch.preferences_append.explanation_style ?? []),
					]),
					practice_style: uniqueStrings([
						...profile.preferences.practice_style,
						...(patch.preferences_append.practice_style ?? []),
					]),
					feedback_tone: uniqueStrings([
						...profile.preferences.feedback_tone,
						...(patch.preferences_append.feedback_tone ?? []),
					]),
					avoid: uniqueStrings([...profile.preferences.avoid, ...(patch.preferences_append.avoid ?? [])]),
				},
				fields,
			);
		}

		if (patch.profile_summary_append?.trim()) {
			const lines = [
				...profile.profile_summary.split("\n").filter(Boolean),
				patch.profile_summary_append.trim(),
			];
			profile.profile_summary = lines.slice(Math.max(0, lines.length - 10)).join("\n");
		}
		return true;
	});
}
