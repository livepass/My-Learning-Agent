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
import { extractE1Quotes, extractRawQuotes, type RawQuote } from "./quotes.js";

export type ReplyStatus = "ok" | "error" | "timeout" | "invalid_json" | "output_truncated";

export interface ProviderReply {
	text: string;
	status: ReplyStatus;
	finish_reason: string | null;
	usage: { input_tokens: number | null; output_tokens: number | null };
	latency_ms: number;
}

/** The only field the arms read from a sample. */
export interface ArmSample {
	student_answer: string;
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
}

export function emptyArm(): ArmResult {
	return { ordinary_result: null, ordinary_score: null, ordinary_error: null, verdict: null, error: null, quotes: [], raw_quotes: [] };
}

export function fakeAttempt(question: LearningQuestion, answer: string): LearningAttempt {
	return {
		session_id: "session_b2b3",
		attempt_id: `att_${question.question_id}`,
		question_id: question.question_id,
		question_version: question.question_version,
		answer,
		accepted_at: "2026-12-11T00:00:00.000Z",
		accepted_revision: 1,
		question,
		hints: { through_sequence: 0, exposure_ids: [], hint_level: 0, answer_revealed: false },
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
	const attempt = fakeAttempt(question, sample.student_answer);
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
	if (reply.status !== "ok") return { ...empty, error: reply.status, ordinary_error: reply.status };
	try {
		const candidate = parseAssessmentCandidate(reply.text, question);
		const assessment = validateOrdinary(sample, question, candidate, model);
		return { ...empty, ordinary_result: assessment.result, ordinary_score: assessment.score ?? null };
	} catch (err) {
		const message = `invalid:${err instanceof Error ? err.message : String(err)}`;
		return { ...empty, error: message, ordinary_error: message };
	}
}

export function runE1(sample: ArmSample, question: LearningQuestion, reply: ProviderReply, model: LearningModelIdentity): ArmResult {
	const empty = emptyArm();
	const rawQuotes = extractE1Quotes(reply.text, sample.student_answer);
	if (reply.status !== "ok") return { ...empty, error: reply.status, ordinary_error: reply.status, raw_quotes: rawQuotes };
	const parsed = parseJson(reply.text);
	if (!parsed || typeof parsed !== "object") return { ...empty, error: "invalid_json", raw_quotes: rawQuotes };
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
		return { ...empty, ordinary_result: ordinaryResult, ordinary_score: ordinaryScore, ordinary_error: ordinaryError, error: "invalid_diagnosis", raw_quotes: rawQuotes };
	}
	const verdict = diagnosis.verdict;
	const valid = ["correct_understanding", "misconception_present", "partial_understanding", "insufficient_evidence"];
	if (!valid.includes(verdict)) {
		return { ...empty, ordinary_result: ordinaryResult, ordinary_score: ordinaryScore, ordinary_error: ordinaryError, error: "invalid_verdict", raw_quotes: rawQuotes };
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
		raw_quotes: rawQuotes,
		explanation: typeof diagnosis.explanation === "string" ? diagnosis.explanation : undefined,
	};
}

export function runE2(sample: ArmSample, question: LearningQuestion, reply: ProviderReply, model: LearningModelIdentity): ArmResult {
	const empty = emptyArm();
	if (reply.status !== "ok") return { ...empty, error: reply.status, ordinary_error: reply.status };
	const rawQuotes = extractRawQuotes(reply.text, sample.student_answer);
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
			raw_quotes: rawQuotes,
		};
	} catch (err) {
		const message = `invalid:${err instanceof Error ? err.message : String(err)}`;
		return { ...empty, error: message, ordinary_error: message, raw_quotes: rawQuotes };
	}
}

/** Re-export so the experiment script has one import for prompt building. */
export { buildScoringPrompt, parseJson };
