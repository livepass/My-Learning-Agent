import { EventEmitter } from "./event-emitter.js";
import {
	getLearnerProfile,
	patchLearnerProfile,
	createGoal as apiCreateGoal,
	updateGoal as apiUpdateGoal,
	deleteGoal as apiDeleteGoal,
	updateKnowledge as apiUpdateKnowledge,
	updateMisconception as apiUpdateMisconception,
	getLearningRecommendations,
	getMisconceptionEvidenceSummary,
	confirmMisconceptionClosure as apiConfirmMisconceptionClosure,
	type MisconceptionEvidenceSummaryResult,
} from "../api/learner.js";
import type {
	LearnerProfile,
	LearningGoal,
	KnowledgeState,
	Misconception,
	LearnerPreferences,
	RecommendationSnapshot,
} from "../types/learner.js";

interface LearnerStoreEvents {
	change: void;
}

/**
 * E5.3-A-R2.2 (P1-01) — learner error text must be learner-readable.
 *
 * The server's stable error code (data.error) is mapped to a friendly message;
 * a server sentence is only reused when it is not an internal/technical
 * string. Raw "Internal server error", filesystem error codes or stack traces
 * are never returned to the UI.
 */
const INTERNAL_ERROR_TEXT = /internal server error|\bE(PERM|ACCES|NOENT|ROFS|NOTDIR|EXIST|INVAL)\b|\bat\s+\S+:\d+|stack trace|TypeError|ReferenceError/i;

function stableServerCode(err: unknown): string | undefined {
	const code = (err as { data?: { error?: unknown } } | undefined)?.data?.error;
	return typeof code === "string" ? code : undefined;
}

function safeServerMessage(err: unknown): string {
	const data = (err as { data?: { message?: unknown } } | undefined)?.data;
	const message = typeof data?.message === "string" ? data.message.trim() : "";
	return message && !INTERNAL_ERROR_TEXT.test(message) ? message : "";
}

function codeMessage(code: string | undefined): string | null {
	if (code === "storage_unavailable") return "无法访问本地学习数据目录，请检查存储位置或目录权限。";
	if (code === "workspace_unavailable") return "当前工作区暂时不可用，部分文件功能受到限制。";
	if (code === "app_initialization_failed") return "应用初始化未完成，请稍后重试。";
	return null;
}

/** A plain (non-internal) Error message, e.g. a local network error. */
function rawErrorIfSafe(err: unknown): string {
	if (!(err instanceof Error)) return "";
	const raw = err.message.trim();
	if (!raw || INTERNAL_ERROR_TEXT.test(raw)) return "";
	return raw;
}

/** One public message for both global and concept-scoped recommendation reads. */
function recommendationErrorMessage(err: unknown): string {
	const mapped = codeMessage(stableServerCode(err));
	if (mapped) return mapped;
	const serverMessage = safeServerMessage(err);
	if (serverMessage) return serverMessage;
	const status = (err as { status?: number } | undefined)?.status;
	if (status === 503) return "学习档案暂时不可用，无法生成下一步建议。";
	const raw = rawErrorIfSafe(err);
	if (raw) return raw;
	return "学习档案暂时不可用，无法生成下一步建议。";
}

/**
 * Learner-store error text: the server's own reason when it sent one.
 *
 * A closure confirmation refused with 409 is not an outage — it means the
 * evidence changed — so the message must come from the server rather than from
 * a status-code table that would call every conflict "please retry".
 */
function describeLearnerError(err: unknown): string {
	const mapped = codeMessage(stableServerCode(err));
	if (mapped) return mapped;
	const serverMessage = safeServerMessage(err);
	if (serverMessage) return serverMessage;
	const status = (err as { status?: number } | undefined)?.status;
	if (status === 503) return "学习档案暂时不可用，请稍后重试。";
	const raw = rawErrorIfSafe(err);
	if (raw) return raw;
	return "学习档案暂时不可用，请稍后重试。";
}

class LearnerStoreImpl extends EventEmitter<LearnerStoreEvents> {
	profile: LearnerProfile | null = null;
	isLoading = false;
	isSaving = false;
	error: string | null = null;
	/** Last read snapshot of GET /api/learner/recommendations (C4-B). */
	recommendations: RecommendationSnapshot | null = null;
	recommendationsLoading = false;
	recommendationsError: string | null = null;
	/** Newest recommendation read; an older response must not overwrite it. */
	private _recommendationTicket = 0;
	/**
	 * Concept-scoped advice for the practice page.
	 *
	 * Kept separate from the global Top-3 list: the current concept may rank 4th
	 * globally and would otherwise never be readable. The request concept is
	 * stored beside the snapshot so the page can verify identity before rendering.
	 */
	conceptRecommendation: RecommendationSnapshot | null = null;
	conceptRecommendationConceptId: string | null = null;
	conceptRecommendationLoading = false;
	conceptRecommendationError: string | null = null;
	private _conceptRecommendationTicket = 0;

	async load(): Promise<void> {
		this.isLoading = true;
		this.error = null;
		this.emit("change", undefined);
		try {
			this.profile = await getLearnerProfile();
		} catch (err) {
			this.error = describeLearnerError(err);
		} finally {
			this.isLoading = false;
			this.emit("change", undefined);
		}
	}

	/**
	 * Read the next-step recommendations (C4-B).
	 *
	 * Pure read: the server derives them from L1 at request time. The ticket
	 * makes only the newest request paintable, so a slow response from before a
	 * C3 record can never overwrite suggestions computed after it.
	 */
	async loadRecommendations(limit = 3): Promise<void> {
		const ticket = ++this._recommendationTicket;
		this.recommendationsLoading = true;
		this.recommendationsError = null;
		this.emit("change", undefined);
		try {
			const snapshot = await getLearningRecommendations(limit);
			if (ticket !== this._recommendationTicket) return;
			this.recommendations = snapshot;
		} catch (err) {
			if (ticket !== this._recommendationTicket) return;
			// A failed read invalidates the previous snapshot: keeping it would
			// present stale advice as current. The error is the only state the UI
			// may render now.
			this.recommendations = null;
			this.recommendationsError = recommendationErrorMessage(err);
		} finally {
			if (ticket === this._recommendationTicket) {
				this.recommendationsLoading = false;
				this.emit("change", undefined);
			}
		}
	}

	/**
	 * Read the advice for exactly one concept (practice page).
	 *
	 * The server matches the concept against the real L1 profile before applying
	 * the rules, so a concept outside the global Top 3 still gets its own answer.
	 * Clearing at the start prevents the previous concept's card from surviving a
	 * switch; the ticket prevents a late response for an old concept from
	 * repainting after the question has moved on.
	 */
	async loadConceptRecommendation(conceptId: string): Promise<void> {
		const ticket = ++this._conceptRecommendationTicket;
		this.conceptRecommendationConceptId = conceptId;
		this.conceptRecommendation = null;
		this.conceptRecommendationError = null;
		this.conceptRecommendationLoading = true;
		this.emit("change", undefined);
		try {
			const snapshot = await getLearningRecommendations(3, conceptId);
			if (ticket !== this._conceptRecommendationTicket) return;
			if (snapshot.concept_id !== conceptId) {
				this.conceptRecommendation = null;
				this.conceptRecommendationError = "推荐结果与当前知识点不一致，请重新加载。";
				return;
			}
			this.conceptRecommendation = snapshot;
		} catch (err) {
			if (ticket !== this._conceptRecommendationTicket) return;
			this.conceptRecommendation = null;
			this.conceptRecommendationError = recommendationErrorMessage(err);
		} finally {
			if (ticket === this._conceptRecommendationTicket) {
				this.conceptRecommendationLoading = false;
				this.emit("change", undefined);
			}
		}
	}

	async patchSummary(summary: string): Promise<void> {
		this.isSaving = true;
		this.emit("change", undefined);
		try {
			this.profile = await patchLearnerProfile({ profile_summary: summary });
		} finally {
			this.isSaving = false;
			this.emit("change", undefined);
		}
	}

	async patchPreferences(prefs: LearnerPreferences): Promise<void> {
		this.isSaving = true;
		this.emit("change", undefined);
		try {
			this.profile = await patchLearnerProfile({ preferences: prefs });
		} finally {
			this.isSaving = false;
			this.emit("change", undefined);
		}
	}

	async addGoal(input: Partial<LearningGoal>): Promise<LearningGoal> {
		const goal = await apiCreateGoal(input);
		if (this.profile) {
			this.profile = { ...this.profile, goals: [goal, ...this.profile.goals] };
			this.emit("change", undefined);
		}
		return goal;
	}

	async patchGoal(goalId: string, patch: Partial<LearningGoal>): Promise<void> {
		const updated = await apiUpdateGoal(goalId, patch);
		if (this.profile) {
			this.profile = {
				...this.profile,
				goals: this.profile.goals.map((g) => (g.goal_id === goalId ? updated : g)),
			};
			this.emit("change", undefined);
		}
	}

	async deleteGoal(goalId: string): Promise<void> {
		await apiDeleteGoal(goalId);
		if (this.profile) {
			this.profile = {
				...this.profile,
				goals: this.profile.goals.filter((g) => g.goal_id !== goalId),
			};
			this.emit("change", undefined);
		}
	}

	async patchKnowledge(conceptId: string, patch: Partial<KnowledgeState>): Promise<void> {
		const updated = await apiUpdateKnowledge(conceptId, patch);
		if (this.profile) {
			this.profile = {
				...this.profile,
				knowledge_states: this.profile.knowledge_states.map((k) =>
					k.concept_id === conceptId ? updated : k,
				),
			};
			this.emit("change", undefined);
		}
	}

	async patchMisconception(miscId: string, patch: Partial<Misconception>): Promise<void> {
		const updated = await apiUpdateMisconception(miscId, patch);
		if (this.profile) {
			this.profile = {
				...this.profile,
				misconceptions: this.profile.misconceptions.map((m) =>
					m.misconception_id === miscId ? updated : m,
				),
			};
			this.emit("change", undefined);
		}
	}

	/**
	 * E5.2-B3-P4 — the section's evidence summary, read on its own.
	 *
	 * It lives beside the profile because it explains the same records, but it
	 * is *not* folded into `profile`: the server owns both, and merging them in
	 * the store would create a second shape of a misconception the rest of the
	 * app does not know about.
	 */
	misconceptionEvidence: MisconceptionEvidenceSummaryResult | null = null;
	misconceptionEvidenceLoading = false;
	misconceptionEvidenceError: string | null = null;
	private _evidenceTicket = 0;

	async loadMisconceptionEvidence(): Promise<void> {
		const ticket = ++this._evidenceTicket;
		this.misconceptionEvidenceLoading = true;
		this.misconceptionEvidenceError = null;
		this.emit("change", undefined);
		try {
			const result = await getMisconceptionEvidenceSummary();
			if (ticket !== this._evidenceTicket) return;
			this.misconceptionEvidence = result;
		} catch (err) {
			if (ticket !== this._evidenceTicket) return;
			// Keep the previous summary on screen: it still describes the records
			// it was read for, and the page labels it as stale rather than empty.
			this.misconceptionEvidenceError = describeLearnerError(err);
		} finally {
			if (ticket === this._evidenceTicket) {
				this.misconceptionEvidenceLoading = false;
				this.emit("change", undefined);
			}
		}
	}

	/**
	 * Confirm a closure the fold proposed, then refresh both reads.
	 *
	 * A refusal is returned to the caller, not swallowed: the page must show the
	 * server's reason (the evidence no longer supports closing the record) and
	 * re-read, because the proposal it rendered is now known to be stale.
	 */
	async confirmMisconceptionClosure(
		miscId: string,
		input: { concept_id: string; description: string; proposal_id: string },
	): Promise<{ ok: true } | { ok: false; message: string }> {
		this.isSaving = true;
		this.emit("change", undefined);
		try {
			await apiConfirmMisconceptionClosure(miscId, input);
		} catch (err) {
			await this.load();
			void this.loadMisconceptionEvidence();
			return { ok: false, message: describeLearnerError(err) };
		} finally {
			this.isSaving = false;
		}
		await this.load();
		void this.loadMisconceptionEvidence();
		return { ok: true };
	}
}

export const learnerStore = new LearnerStoreImpl();
