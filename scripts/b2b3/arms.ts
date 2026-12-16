/**
 * E5.2-B2-B3-R1 — the three scoring arms, extracted so they can be tested.
 *
 * These functions used to live inside `scripts/e52-b2b3-experiment.mts`, which
 * meant the only way to check how a malformed reply is handled was to run the
 * whole experiment. They are pure: a reply in, an arm result out. No file IO,
 * no provider, no clock.
 *
 * E1's ordinary assessment goes through the *same* production validator as
 * E0/E2 (F07): reading `ordinary.result` directly accepted a reply that
 * production would have rejected.
 */

import { buildScoringPrompt, parseAssessmentCandidate } from "../../apps/learning-agent/src/learning/scoring.js";
import { evaluateDiagnosis } from "../../apps/learning-agent/src/learning/diagnostic-derive.js";
import { validateAssessmentCandidate } from "../../apps/learning-agent/src/learning/contracts.js";
import type {
	LearningAttempt,
	LearningModelIdentity,
	LearningQuestion,
} from "../../apps/learning-agent/src/memory/learner/types.js";

import { parseJson } from "./json.js";
import { attachQualification, extractE1Quotes, extractRawQuotes, type RawQuote } from "./quotes.js";

export type ReplyStatus = "ok" | "error" | "timeout" | "invalid_json" | "output_truncated";

export interface ProviderReply {
	text: string;
	status: ReplyStatus;
	finish_reason: string | null;
	usage: { input_tokens: number | null; output_tokens: number | null };
	latency_ms: number;
	/** Transport facts, when there were any. Never inferred. */
	http_status?: number | null;
	returned_model_id?: string | null;
	error_type?: string | null;
}

/**
 * The fields the arms read from a sample.
 *
 * `hint_context` is the legitimate hint the learner saw, when there was one
 * (§9). It is carried so the synthetic attempt reflects the real hint state and
 * so all three arms receive the same visible context; it never contains a gold
 * label or a review reason.
 */
export interface ArmSample {
	student_answer: string;
	hint_context?: string | null;
}

export interface ArmResult {
	ordinary_result: string | null;
	ordinary_score: number | null;
	ordinary_error: string | null;
	verdict: string | null;
	error: string | null;
	quotes: Array<{ indicator_id?: string; quote: string; in_answer: boolean }>;
	raw_quotes: RawQuote[];
	explanation?: string;
	/** E2 only: the server-side derivation, kept for post-hoc attribution. */
	basis?: unknown;
	judgments?: unknown;
	path?: string[];
	/** The model's own ordinary verdict before the server recomputed it. */
	candidate_result?: string;
	criteria?: unknown;
	/** Raw reply, for the record; the runner stores it separately as well. */
	raw_reply?: string;
	prompt?: string | null;
}

export function emptyArm(): ArmResult {
	return { ordinary_result: null, ordinary_score: null, ordinary_error: null, verdict: null, error: null, quotes: [], raw_quotes: [] };
}

/**
 * The synthetic attempt for one answer.
 *
 * §9: R2 hard-coded `hint_level: 0`, so a hint-assisted sample was scored as if
 * the learner had received no hint at all. The level now follows the sample's
 * recorded `hint_context` — 1 when a hint was visible, 0 when none was. The
 * exposure id list stays empty because the experiment has no exposure ids; the
 * level is what the evidence attribution reads.
 */
export function fakeAttempt(question: LearningQuestion, answer: string, hintContext: string | null = null): LearningAttempt {
	const hinted = typeof hintContext === "string" && hintContext.trim().length > 0;
	return {
		session_id: "session_b2b3",
		attempt_id: `att_${question.question_id}`,
		question_id: question.question_id,
		question_version: question.question_version,
		answer,
		accepted_at: "2026-12-11T00:00:00.000Z",
		accepted_revision: 1,
		question,
		hints: { through_sequence: hinted ? 1 : 0, exposure_ids: [], hint_level: hinted ? 1 : 0, answer_revealed: false },
		evaluation_attempts: 1,
		progress: { stage: "answer_saved" },
	};
}

/** The production validator call, shared by all three arms. */
export function validateOrdinary(
	sample: ArmSample,
	question: LearningQuestion,
	candidate: { result: string; feedback: string; unknown_reason?: string; criteria: Array<{ criterion_id: string; judgment: string; explanation: string }> },
	model: LearningModelIdentity,
) {
	const attempt = fakeAttempt(question, sample.student_answer, sample.hint_context ?? null);
	return validateAssessmentCandidate({
		question_id: attempt.question_id,
		question_version: attempt.question_version,
		result: candidate.result,
		feedback: candidate.feedback,
		...(candidate.unknown_reason ? { unknown_reason: candidate.unknown_reason } : {}),
		criteria: candidate.criteria,
	}, attempt, model, new Date("2026-12-11T00:00:00.000Z"));
}

export function runE0(sample: ArmSample, question: LearningQuestion, reply: ProviderReply, model: LearningModelIdentity): ArmResult {
	const empty = emptyArm();
	if (reply.status !== "ok") return { ...empty, error: reply.status, ordinary_error: reply.status, raw_reply: reply.text };
	try {
		const candidate = parseAssessmentCandidate(reply.text, question);
		const assessment = validateOrdinary(sample, question, candidate, model);
		return {
			...empty,
			ordinary_result: assessment.result,
			ordinary_score: assessment.score ?? null,
			candidate_result: candidate.result,
			criteria: candidate.criteria,
			raw_reply: reply.text,
		};
	} catch (err) {
		const message = `invalid:${err instanceof Error ? err.message : String(err)}`;
		return { ...empty, error: message, ordinary_error: message, raw_reply: reply.text };
	}
}

export function runE1(sample: ArmSample, question: LearningQuestion, reply: ProviderReply, model: LearningModelIdentity): ArmResult {
	const empty = emptyArm();
	const rawQuotes = extractE1Quotes(reply.text, sample.student_answer);
	if (reply.status !== "ok") return { ...empty, error: reply.status, ordinary_error: reply.status, raw_quotes: rawQuotes, raw_reply: reply.text };
	const parsed = parseJson(reply.text);
	if (!parsed || typeof parsed !== "object") return { ...empty, error: "invalid_json", raw_quotes: rawQuotes, raw_reply: reply.text };
	const record = parsed as Record<string, unknown>;
	const ordinary = record.ordinary_assessment as Record<string, unknown> | undefined;
	const diagnosis = record.diagnosis as Record<string, unknown> | undefined;

	// E1's ordinary result goes through the *same* production validator as E0/E2.
	let ordinaryResult: string | null = null;
	let ordinaryScore: number | null = null;
	let ordinaryError: string | null = null;
	if (ordinary && typeof ordinary === "object") {
		const criteria = Array.isArray(ordinary.criteria) ? ordinary.criteria : [];
		try {
			const assessment = validateOrdinary(sample, question, {
				result: String(ordinary.result ?? ""),
				feedback: typeof ordinary.feedback === "string" ? ordinary.feedback : "",
				...(typeof ordinary.unknown_reason === "string" ? { unknown_reason: ordinary.unknown_reason } : {}),
				criteria: criteria.map((item) => {
					const entry = item as Record<string, unknown>;
					return {
						criterion_id: String(entry.criterion_id ?? ""),
						judgment: String(entry.judgment ?? ""),
						explanation: typeof entry.explanation === "string" ? entry.explanation : "",
					};
				}),
			}, model);
			ordinaryResult = assessment.result;
			ordinaryScore = assessment.score ?? null;
		} catch (err) {
			ordinaryError = `invalid:${err instanceof Error ? err.message : String(err)}`;
		}
	} else {
		ordinaryError = "missing_ordinary_assessment";
	}

	if (!diagnosis || typeof diagnosis.verdict !== "string") {
		return { ...empty, ordinary_result: ordinaryResult, ordinary_score: ordinaryScore, ordinary_error: ordinaryError, error: "invalid_diagnosis", raw_quotes: rawQuotes, raw_reply: reply.text };
	}
	const verdict = diagnosis.verdict;
	const valid = ["correct_understanding", "misconception_present", "partial_understanding", "insufficient_evidence"];
	if (!valid.includes(verdict)) {
		return { ...empty, ordinary_result: ordinaryResult, ordinary_score: ordinaryScore, ordinary_error: ordinaryError, error: "invalid_verdict", raw_quotes: rawQuotes, raw_reply: reply.text };
	}
	const quotes = rawQuotes
		.filter((quote) => quote.is_string && !quote.is_empty)
		.map((quote) => ({ quote: String(quote.raw), in_answer: quote.in_answer }));
	return {
		ordinary_result: ordinaryResult,
		ordinary_score: ordinaryScore,
		ordinary_error: ordinaryError,
		verdict,
		error: null,
		quotes,
		// E1 has no per-indicator qualification: `qualified` stays null and the
		// statistics report N/A rather than a fabricated 0%.
		raw_quotes: rawQuotes,
		explanation: typeof diagnosis.explanation === "string" ? diagnosis.explanation : undefined,
		candidate_result: ordinary ? String(ordinary.result ?? "") : undefined,
		criteria: ordinary && Array.isArray(ordinary.criteria) ? ordinary.criteria : undefined,
		raw_reply: reply.text,
	};
}

export function runE2(sample: ArmSample, question: LearningQuestion, reply: ProviderReply, model: LearningModelIdentity): ArmResult {
	const empty = emptyArm();
	// F06: extract the raw quotes before anything can reject the reply, so a
	// malformed answer still reports the quotes it actually submitted.
	const rawQuotes = extractRawQuotes(reply.text, sample.student_answer);
	if (reply.status !== "ok") return { ...empty, error: reply.status, ordinary_error: reply.status, raw_quotes: rawQuotes };
	try {
		const candidate = parseAssessmentCandidate(reply.text, question);
		const assessment = validateOrdinary(sample, question, candidate, model);
		const plan = question.diagnostic_plan!;
		const evaluation = evaluateDiagnosis({ plan, answer: sample.student_answer, raw: candidate.diagnostic_observations });
		if (!evaluation.ok) {
			return {
				...empty,
				ordinary_result: assessment.result,
				ordinary_score: assessment.score ?? null,
				error: `invalid_observation:${evaluation.code}`,
				raw_quotes: rawQuotes,
			};
		}
		// R2 (§6.4): qualification is part of the formal result, not a separate
		// reporting pass. Each submitted quote carries what the server decided.
		const qualified = attachQualification(rawQuotes, evaluation.outcome.judgments);
		const quotes = evaluation.outcome.judgments
			.filter((item) => typeof item.quote === "string" && item.quote.length > 0)
			.map((item) => ({ indicator_id: item.indicator_id, quote: item.quote!, in_answer: sample.student_answer.includes(item.quote!) }));
		return {
			ordinary_result: assessment.result,
			ordinary_score: assessment.score ?? null,
			ordinary_error: null,
			verdict: evaluation.outcome.verdict,
			error: null,
			quotes,
			raw_quotes: qualified,
			// R2 (§6.7): keep the derivation so a real run can be attributed later.
			basis: evaluation.outcome.basis,
			judgments: evaluation.outcome.judgments,
			path: evaluation.outcome.path,
			prompt: null,
			raw_reply: reply.text,
			candidate_result: candidate.result,
			criteria: candidate.criteria,
		};
	} catch (err) {
		const message = `invalid:${err instanceof Error ? err.message : String(err)}`;
		return { ...empty, error: message, ordinary_error: message, raw_quotes: rawQuotes, raw_reply: reply.text };
	}
}

/** Re-export so the experiment script has one import for prompt building. */
export { buildScoringPrompt, parseJson };
