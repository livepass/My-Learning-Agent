import { apiFetch } from "./client.js";
import type {
	LearnerProfile, LearningGoal, KnowledgeState, Misconception, MisconceptionStatus, LearnerPreferences,
	RecommendationSnapshot, LearningActionContext, LearningActionIntentInput,
} from "../types/learner.js";
import type { MisconceptionDiagnosisVerdict } from "./learning.js";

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

/**
 * E5.2-B3-P4: one misconception's evidence, as the server classifies it.
 *
 * Read-only. Every field comes from the fold, so the page never has to decide
 * whether an answer "counted" — it renders what the state machine counted.
 */
export type MisconceptionEvidenceQualification =
	| "independent_positive"
	| "guided_positive"
	| "negative"
	| "exposure"
	| "partial"
	| "insufficient"
	| "conflicting"
	| "invalid";

export interface MisconceptionEvidenceRow {
	seq: number;
	event_id: string;
	attempt_id: string;
	occurred_at: string;
	verdict: MisconceptionDiagnosisVerdict;
	qualification: MisconceptionEvidenceQualification;
	hint_level: 0 | 1 | 2 | 3;
	answer_revealed: boolean;
	hint_known: boolean;
	item_key: string | null;
	integrity_error: boolean;
}

export interface MisconceptionEvidenceView {
	misconception_id: string;
	concept_id: string;
	description: string;
	status: MisconceptionStatus;
	proposed_resolved: boolean;
	/** E5.2-B3-P4-R1 (F01): the identity of this closure proposal, when any. */
	proposal_id?: string;
	/** The policy the server runs; `off` means nothing moves automatically. */
	policy: "off" | "repairing" | "suggest" | "reactivate";
	independent_item_count: number;
	independent_items: string[];
	last_evidence_at?: string;
	last_verdict?: MisconceptionDiagnosisVerdict;
	applied_seq?: number;
	integrity_error_seq?: number;
	manual_status: boolean;
	rows: MisconceptionEvidenceRow[];
}

export async function getMisconceptionEvidence(
	miscId: string,
	conceptId: string,
): Promise<MisconceptionEvidenceView> {
	const params = new URLSearchParams({ concept_id: conceptId });
	return apiFetch<MisconceptionEvidenceView>(
		`/api/learner/profile/misconceptions/${encodeURIComponent(miscId)}/evidence?${params.toString()}`,
	);
}

/**
 * E5.2-B3-P4-R2 (P01) — where the repair of a `repairing` misconception can be
 * continued, as the server derives it from persisted state.
 *
 * 「存在合法教学邀请」和「现在可以出题」是两个问题：前者说明这次修复仍然成立，
 * 后者由那个会话自己的检查点决定。`action` 就是服务端给出的答案，页面据此决定
 * 是恢复已有题目、等待评分，还是生成第二道题。
 */
export type RepairContinuationAction =
	| "generate"
	| "resume_question"
	| "resume_attempt"
	| "finish_other_question"
	| "session_paused";

export interface RepairContinuationAvailable {
	availability: "available";
	misconception_id: string;
	concept_id: string;
	description: string;
	status: MisconceptionStatus;
	policy: MisconceptionEvidenceView["policy"];
	independent_item_count: number;
	reason: "teaching_invitation";
	course_id: string;
	session_id: string;
	/** 服务端已存的教学邀请；前端只回传，不构造。 */
	offer_id: string;
	target_description: string;
	teaching_completed_at: string;
	action: RepairContinuationAction;
	question_id?: string;
	question_version?: string;
	attempt_stage?: string;
}

export interface RepairContinuationUnavailable {
	availability: "unavailable";
	misconception_id: string;
	concept_id: string;
	description: string;
	status: MisconceptionStatus;
	policy: MisconceptionEvidenceView["policy"];
	independent_item_count: number;
	/** 稳定原因码；文案由页面翻译，服务端同时给出可读 message。 */
	reason: string;
	message: string;
}

export type RepairContinuationView = RepairContinuationAvailable | RepairContinuationUnavailable;

export async function getRepairContinuation(
	miscId: string,
	conceptId: string,
): Promise<RepairContinuationView> {
	const params = new URLSearchParams({ concept_id: conceptId });
	return apiFetch<RepairContinuationView>(
		`/api/learner/misconceptions/${encodeURIComponent(miscId)}/repair-continuation?${params.toString()}`,
	);
}

/**
 * The same information for every record, for the profile list.
 *
 * One read for the section: the list shows the counted items and newest verdict
 * per row, and opening one row's detail is a separate, on-demand request.
 */
export interface MisconceptionEvidenceSummary {
	misconception_id: string;
	concept_id: string;
	/** The record's own description, so a screen can name it without a second read. */
	description: string;
	status: MisconceptionStatus;
	proposed_resolved: boolean;
	/**
	 * E5.2-B3-P4-R1 (F01): the identity of *this* closure proposal.
	 *
	 * A proposal belongs to one repair cycle. The page must echo this value when
	 * confirming; `proposed_resolved: true` alone cannot tell a fresh cycle from
	 * the one the learner actually read, and the server refuses a mismatch.
	 */
	proposal_id?: string;
	independent_item_count: number;
	last_evidence_at?: string;
	last_verdict?: MisconceptionDiagnosisVerdict;
	integrity_error_seq?: number;
	manual_status: boolean;
}

export interface MisconceptionEvidenceSummaryResult {
	policy: MisconceptionEvidenceView["policy"];
	items: MisconceptionEvidenceSummary[];
}

export async function getMisconceptionEvidenceSummary(): Promise<MisconceptionEvidenceSummaryResult> {
	return apiFetch<MisconceptionEvidenceSummaryResult>("/api/learner/misconceptions/evidence");
}

/**
 * E5.2-B3-P4: confirm a closure the fold proposed.
 *
 * The server re-validates the proposal and the record identity before writing;
 * a refusal (409) is a real answer — the evidence no longer supports closing
 * the record — and the page must show it instead of retrying or writing the
 * status through the generic editor.
 *
 * E5.2-B3-P4-R1 (F01): `proposal_id` is mandatory. It names the proposal the
 * learner was shown, and the server refuses a stale one, so a page opened in an
 * older repair cycle cannot close the record on evidence it never displayed.
 */
export async function confirmMisconceptionClosure(
	miscId: string,
	input: { concept_id: string; description: string; proposal_id: string },
): Promise<{ changed: boolean; misconception: Misconception }> {
	return apiFetch<{ changed: boolean; misconception: Misconception }>(
		`/api/learner/profile/misconceptions/${encodeURIComponent(miscId)}/confirm-closure`,
		{ method: "POST", body: JSON.stringify(input) },
	);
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
