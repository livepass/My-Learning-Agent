import { apiFetch } from "./client.js";
import type {
	LearnerProfile, LearningGoal, KnowledgeState, Misconception, LearnerPreferences, RecommendationSnapshot,
	LearningActionContext, LearningActionIntentInput,
} from "../types/learner.js";

export async function getLearnerProfile(): Promise<LearnerProfile> {
	return apiFetch<LearnerProfile>("/api/learner/profile");
}

export async function patchLearnerProfile(patch: { profile_summary?: string; preferences?: LearnerPreferences }): Promise<LearnerProfile> {
	return apiFetch<LearnerProfile>("/api/learner/profile", {
		method: "PATCH",
		body: JSON.stringify(patch),
	});
}

export async function createGoal(input: Partial<LearningGoal>): Promise<LearningGoal> {
	return apiFetch<LearningGoal>("/api/learner/profile/goals", {
		method: "POST",
		body: JSON.stringify(input),
	});
}

export async function updateGoal(goalId: string, patch: Partial<LearningGoal>): Promise<LearningGoal> {
	return apiFetch<LearningGoal>(`/api/learner/profile/goals/${encodeURIComponent(goalId)}`, {
		method: "PATCH",
		body: JSON.stringify(patch),
	});
}

export async function deleteGoal(goalId: string): Promise<void> {
	await apiFetch(`/api/learner/profile/goals/${encodeURIComponent(goalId)}`, { method: "DELETE" });
}

export async function updateKnowledge(conceptId: string, patch: Partial<KnowledgeState>): Promise<KnowledgeState> {
	return apiFetch<KnowledgeState>(`/api/learner/profile/knowledge/${encodeURIComponent(conceptId)}`, {
		method: "PATCH",
		body: JSON.stringify(patch),
	});
}

export async function updateMisconception(miscId: string, patch: Partial<Misconception>): Promise<Misconception> {
	return apiFetch<Misconception>(`/api/learner/profile/misconceptions/${encodeURIComponent(miscId)}`, {
		method: "PATCH",
		body: JSON.stringify(patch),
	});
}

/** C4-B: read-only recommendations. Never creates evidence or a checkpoint. */
export async function getLearningRecommendations(
	limit = 3,
	conceptId?: string,
): Promise<RecommendationSnapshot> {
	const params = new URLSearchParams();
	if (limit !== 3) params.set("limit", String(limit));
	if (conceptId) params.set("concept_id", conceptId);
	const query = params.toString();
	return apiFetch<RecommendationSnapshot>(`/api/learner/recommendations${query ? `?${query}` : ""}`);
}

/**
 * E5.1 — re-validate one recommendation before offering to execute it.
 *
 * Read-only. The page never derives a course or a concept name from what it
 * rendered earlier; this response is the only source for the confirmation.
 */
export async function getLearningActionContext(
	intent: LearningActionIntentInput,
): Promise<LearningActionContext> {
	return apiFetch<LearningActionContext>("/api/learner/action-context", {
		method: "POST",
		body: JSON.stringify(intent),
	});
}
