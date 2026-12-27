import { readManifestAsync } from "../memory/l2/manifest-store.js";
import { readTextAsync } from "../storage/file-store.js";
import { resolveContainedPathAsync } from "../utils/path-safety.js";
import { indexedPassage, materialMatch, sourceIntact, verifiedPassage } from "../memory/l2/verified-passage.js";
import { canCommitNextQuestion, nextQuestionRejectionMessage, publicQuestion, validateQuestionDiagnosticBinding } from "./contracts.js";
import { LearningRecordError, type LearningRecordStore } from "./record-store.js";
import { selectKnowledgeSource, type KnowledgeCandidate } from "./knowledge-source.js";
import { resolveDesignation, retrievalCandidates, type KnowledgeLookupDeps } from "./knowledge-lookup.js";
import { MAX_SNIPPET_CHARS, generateQuestion, type GeneratedQuestion, type QuestionGenerationFailureCode } from "./question-generator.js";
import { requestFingerprint, type QuestionGenerationRequest } from "./question-request.js";
import type { ModelCompletion } from "../shared/model-completion.js";
import { questionContentFingerprint } from "../shared/question-content.js";
import type { L2SearchResult } from "../memory/l2/l2-search.js";
import type { LearningModelIdentity, LearningQuestion, MisconceptionRepairTarget, PublicLearningQuestion } from "../memory/learner/types.js";

/**
 * C1 orchestration: knowledge selection → model generation → atomic commit.
 *
 * The order is deliberate and mirrors the task's reliability contract:
 *
 *   read record → check state → **outside the lock**: choose knowledge, call
 *   the model, validate → **inside the lock**: re-check session/record/
 *   revision/state/idempotency → append question, set awaiting_answer, bump
 *   revision once.
 *
 * Nothing is written before validation, so a failed generation leaves the
 * record byte-identical and the checkpoint untouched.
 */

export interface QuestionServiceDeps {
	learningRecordStore: LearningRecordStore;
	l2DataDir: string;
	/** L2 switch from the effective capabilities. */
	l2Enabled: boolean;
	/** Indexed search; `null` means "retrieval unavailable", not "no matches". */
	search: ((query: string, options?: { sourceIds?: readonly string[] }) => Promise<unknown[] | null>) | null;
	/**
	 * E4.1a: course context resolved by the server from the session binding.
	 * Frozen into the question's private generation metadata, which is what the
	 * evidence adapter later reads — never a client-supplied id.
	 */
	courseId?: string | null;
	/** Session-bound subject for generation only. Never accepted from the request body. */
	courseTitle?: string;
	/**
	 * Active L2 source ids of that course. `undefined` = unclassified legacy
	 * session (no course evidence); `[]` = course with no material (no candidates).
	 */
	allowedSourceIds?: readonly string[];
	courseStillCurrent?: () => Promise<boolean>;
	sourceStillBound?: (id: string) => Promise<boolean>;
	complete: ModelCompletion;
	/** Runtime-reported identity, used only to decide model fallback. */
	currentModel: () => LearningModelIdentity | null;
	sessionExists: (sessionId: string) => boolean;
	/**
	 * E5.2-B1-G11: existence is not write eligibility. A session whose file still
	 * exists may have been archived while the model was generating; the commit
	 * must refuse a *new* question then, while keeping its committed history.
	 *
	 * Evaluated inside the record store's write boundary. Optional so callers
	 * that never deal with archived sessions (and unit tests) stay unchanged.
	 */
	sessionWritable?: () => boolean | Promise<boolean>;
	/**
	 * E5.2-B1-G11: serialize the final eligibility read and the commit against
	 * the archive/unarchive write. Without it the archive flag could flip between
	 * the check and the append. It is the archive owner's own queue (injected
	 * from the server), never a new transaction framework; it is taken only
	 * around the commit, never across the model call.
	 */
	withWriteEligibilityLock?: <T>(fn: () => Promise<T>) => Promise<T>;
	/** Injected for deterministic tests. */
	now?: () => Date;
	lookup?: KnowledgeLookupDeps;
	/**
	 * E5.1-R1: optional execution gate for a declared recommendation action or a
	 * formal review. Called **after** an idempotent replay has been resolved and
	 * before any state check, model call or commit, so a retry always returns its
	 * own question while a new request is judged against the current L1 state.
	 */
	validateRequest?: (request: QuestionGenerationRequest) => Promise<QuestionRequestGate>;
	/**
	 * E5.2-B1: re-check a frozen repair target after generation and immediately
	 * before the commit. The model call can take seconds; a target that stopped
	 * resolving in between must not be frozen into a question.
	 *
	 * This narrows the window, it does not make the L1 profile and the
	 * per-session record one transaction.
	 */
	revalidateRepairTarget?: (target: MisconceptionRepairTarget) => Promise<RepairTargetCheck>;
}

export type RepairTargetCheck =
	| { ok: true; target: MisconceptionRepairTarget }
	| { ok: false; code: string; message: string };

export type QuestionRequestGate =
	| {
		ok: true;
		/**
		 * E5.1-R2-Final: the server's trusted label for this concept. When a
		 * recommendation names a concept, the client's topic text must not move
		 * the generation away from it — the evidence would still land on the
		 * concept id. The override changes only what the model is asked to write
		 * about; the fingerprint, question id and evidence stay on the identity.
		 */
		conceptLabel?: string;
		/**
		 * E5.2-B1: the confirmed repair target this question freezes. Only the
		 * server writes it; a request that asks for verification without one is
		 * refused instead of being answered as ordinary practice.
		 */
		repairTarget?: MisconceptionRepairTarget;
		/**
		 * E5.2-B1-Final F03: the offer handle the server read for this request.
		 * The commit compares it with the record inside the write boundary.
		 */
		repairOfferId?: string;
	}
	| {
		ok: false;
		status: 409 | 503;
		error: string;
		message: string;
	};

export type QuestionServiceFailure = {
	ok: false;
	status: 400 | 404 | 409 | 422 | 502 | 503;
	error: string;
	message: string;
	revision?: number;
	code?: QuestionGenerationFailureCode | "designated_unavailable" | "designated_out_of_scope" | "l2_unavailable" | "conflicting_sources" | "needs_input";
};

export type QuestionServiceResult =
	| {
		ok: true;
		created: boolean;
		record: Awaited<ReturnType<LearningRecordStore["create"]>>;
		question: LearningQuestion;
		publicQuestion: PublicLearningQuestion;
		/** Public source type for the UI: never the page path or the excerpt. */
		knowledge: "l2_document" | "model_knowledge";
	}
	| QuestionServiceFailure;

function failure(status: QuestionServiceFailure["status"], error: string, message: string, extra?: Partial<QuestionServiceFailure>): QuestionServiceFailure {
	return { ok: false, status, error, message, ...extra };
}

function mapRecordError(err: LearningRecordError): QuestionServiceFailure {
	switch (err.code) {
		case "RECORD_NOT_FOUND":
			return failure(404, "learning_not_found", "学习记录不存在，请先初始化。");
		case "RECORD_SESSION_ARCHIVED":
			// E5.2-B1-G11: 409, not 404 — the session and its history still exist;
			// only the new write is refused, and the learner restores it to continue.
			return failure(409, "session_archived", "该会话已归档，仅供查看；恢复会话后才能继续出题。");
		case "RECORD_CONFLICT":
			return failure(409, "learning_conflict", "学习状态已更新，请重新加载后再试。", { revision: err.currentRevision });
		case "RECORD_STATE_INVALID":
			return failure(409, "learning_state_invalid", "当前检查点状态不允许出题。");
		case "RECORD_CORRUPT":
			return failure(422, "learning_corrupt", "学习记录已损坏，已停止写入。");
		case "RECORD_WRITER_LOCK":
		case "RECORD_LOCK_LOST":
		case "RECORD_CLOSED":
			return failure(503, "learning_read_only", "学习记录暂时不可写（可能由另一个进程持有写入权）。");
		default:
			return failure(503, "learning_unavailable", "学习记录暂时不可用。");
	}
}

export async function generateAndCommitQuestion(
	deps: QuestionServiceDeps,
	sessionId: string,
	request: QuestionGenerationRequest,
): Promise<QuestionServiceResult> {
	// 1. The record must already exist. Generation never initialises one.
	let existing;
	try {
		existing = await deps.learningRecordStore.get(sessionId);
	} catch (err) {
		return err instanceof LearningRecordError ? mapRecordError(err) : failure(503, "learning_unavailable", "学习记录暂时不可用。");
	}
	if (!existing) return failure(404, "learning_not_found", "学习记录不存在，请先初始化。");

	const fingerprint = requestFingerprint(request);

	// 2. Idempotent replay: a retry returns its own question even with a stale
	//    revision, and never triggers a second model call.
	const replay = existing.questions.find((question) => question.generation?.request_id === request.request_id);
	if (replay) {
		if (replay.generation?.fingerprint !== fingerprint) {
			return failure(409, "request_conflict", "该请求 ID 已用于不同的出题请求。", {
				revision: existing.checkpoint.revision,
			});
		}
		return {
			ok: true,
			created: false,
			record: existing,
			question: replay,
			publicQuestion: publicQuestion(replay),
			knowledge: replay.knowledge?.kind === "model_knowledge" ? "model_knowledge" : "l2_document",
		};
	}

	// 2b. Execution gate: a declared recommendation action or a formal review is
	//     judged against the stored L1 state here, after the replay above. A new
	//     request cannot use an expired action; a replay never pays this check.
	let trustedConceptLabel: string | undefined;
	let repairTarget: MisconceptionRepairTarget | undefined;
	let repairOfferId: string | undefined;
	if (deps.validateRequest) {
		const gate = await deps.validateRequest(request);
		if (!gate.ok) {
			return failure(gate.status, gate.error, gate.message);
		}
		trustedConceptLabel = gate.conceptLabel;
		repairTarget = gate.repairTarget;
		repairOfferId = gate.repairOfferId;
	}
	// A verification request without a confirmed target is a server inconsistency,
	// never a silent ordinary question: the caller would otherwise believe it
	// verified a misconception.
	if (request.intent === "misconception_verification" && !repairTarget) {
		return failure(409, "repair_target_missing", "本次验证没有可用的已确认目标，未生成题目。");
	}
	if (request.intent !== "misconception_verification" && repairTarget) {
		return failure(409, "repair_target_unexpected", "普通出题请求不能携带误区验证目标。");
	}
	// The label the model and the retrieval see. The request's own label stays
	// untouched for the fingerprint and the replay key.
	const conceptLabel = trustedConceptLabel ?? request.concept_label;

	// 3. Cheap state checks before spending a model call. The same pure decision
	//    runs again inside the store's write boundary; this one only avoids a
	//    pointless model call on an illegal request.
	if (existing.checkpoint.revision !== request.expected_revision) {
		return failure(409, "learning_conflict", "学习状态已更新，请重新加载后再试。", {
			revision: existing.checkpoint.revision,
		});
	}
	const decision = canCommitNextQuestion(existing, {
		...(request.after_attempt_id ? { afterAttemptId: request.after_attempt_id } : {}),
	});
	if (!decision.ok) {
		return failure(409, "learning_state_invalid", nextQuestionRejectionMessage(decision.reason), {
			revision: existing.checkpoint.revision,
		});
	}

	// 4. Knowledge selection, outside the write boundary.
	let candidates: KnowledgeCandidate[] = [];
	// The server's scope always wins over an injected lookup default: a caller
	// cannot accidentally widen retrieval by providing its own deps object.
	// Never broaden an unbound session to the global archive. A model-only
	// request still needs the learner's explicit consent.
	const allowedSourceIds = deps.allowedSourceIds ?? deps.lookup?.allowedSourceIds ?? [];
	if (!deps.courseId) return failure(409, "course_changed", "请在已绑定当前课程的会话中出题。");
	if ((request.allow_model_fallback !== true || request.designated) && !allowedSourceIds.length) {
		return failure(409, "no_knowledge_source", "请先为当前课程关联可检索的资料，或明确允许模型知识。");
	}
	const lookup = {
		...deps.lookup, allowedSourceIds,
		search: async (query: string) => deps.search && deps.l2Enabled
			? await deps.search(query, { sourceIds: allowedSourceIds }) as L2SearchResult[] | null : null,
	};
	if (request.designated) {
		// A designation that names a document we cannot read is "source
		// unavailable", not "document not found" — the two must never be conflated
		// or a broken read looks like an empty knowledge base.
		let resolution;
		try {
			resolution = await resolveDesignation(deps.l2DataDir, request.designated, lookup, conceptLabel);
		} catch {
			resolution = { status: "unavailable" as const, candidates: [] };
		}
		if (resolution.status === "unavailable") {
			return failure(409, "designated_unavailable", "指定的资料内容已变化或无法读取，不能作为本次出题依据。");
		}
		if (resolution.status === "out_of_scope") {
			return failure(409, "designated_out_of_scope", "该资料不属于当前课程，不能作为本次出题依据。");
		}
		candidates = resolution.candidates;
	} else if (deps.search && deps.l2Enabled) {
		const retrieval = await retrievalCandidates(deps.l2DataDir, conceptLabel, lookup)
			.catch(() => ({ status: "unavailable" as const, candidates: [] }));
		if (retrieval.status === "unavailable") {
			// A broken index must not be reported as "the knowledge base is empty".
			return failure(503, "l2_unavailable", "知识库检索暂不可用，请稍后重试或指定资料。");
		}
		candidates = retrieval.candidates;
	}

	const selection = selectKnowledgeSource({
		request: {
			...(request.designated ? { designated: request.designated } : {}),
			query: conceptLabel,
			...(request.goal_id ? { goal_id: request.goal_id } : {}),
			concept_id: request.concept_id,
			allow_model_fallback: request.allow_model_fallback === true && !request.designated,
		},
		candidates,
		// Only needed when the selector actually falls back to model knowledge.
		model: deps.currentModel(),
	});

	if (selection.status !== "selected") {
		if (selection.status === "needs_input") {
			if (selection.reason === "designated_not_found") {
				return failure(404, "designated_not_found", "指定的资料在知识库中找不到，请确认后重试。");
			}
			if (selection.reason === "designated_ambiguous") {
				return failure(409, "designated_ambiguous", "指定的资料匹配到多份来源，请选择其中一份。");
			}
			return failure(409, "conflicting_sources", "多份资料说法不一致，请先确认采用哪一份。");
		}
		if (selection.reason === "designated_unavailable") {
			return failure(409, "designated_unavailable", "指定的资料内容已变化或无法读取，不能作为本次出题依据。");
		}
		if (selection.reason === "model_fallback_disallowed") {
			return failure(422, "no_knowledge_source", "课程材料未命中，请使用原文关键词或补充已索引的资料。未请求模型。");
		}
		// model_identity_unavailable / no_matching_source
		return failure(503, "model_not_ready", "模型尚未就绪，请先完成模型配置。");
	}

	// 5. Keep the adopted excerpt so history survives later L2 edits.
	const source = selection.source;
	const stale = new Error("material_changed");
	let passageVersion: string | undefined;
	const readCurrent = async () => {
		if (source.kind === "model_knowledge") return undefined;
		const { source_id: id, original_content_hash, source_identity } = source.provenance;
		const path = source.snippet.page_path;
		const entries = await (deps.lookup?.manifest ?? readManifestAsync)(deps.l2DataDir);
		const entry = entries.find(e => e.id === id);
		if (!entry || entry.contentHash !== original_content_hash || (entry.source.identity?.trim() || null) !== source_identity) throw stale;
		if (!allowedSourceIds.includes(id) || !await sourceIntact(deps.l2DataDir, entry)) throw stale;
		const version = JSON.stringify([entry.updatedAt, entry.uploadHash, entry.extractedHash, entry.passageHashes?.[path]]);
		passageVersion ??= version;
		if (version !== passageVersion) throw stale;
		const hits = await lookup.search(conceptLabel);
		if (!hits?.some(h => h.path === path && h.sourceIds.length === 1 && h.sourceIds[0] === id
			&& h.via.includes("lexical") && indexedPassage(entry, h))) throw stale;
		const abs = deps.lookup?.page ? null : await resolveContainedPathAsync(deps.l2DataDir, path, true);
		const page = deps.lookup?.page ? await deps.lookup.page(deps.l2DataDir, path) : abs && await readTextAsync(abs, "");
		const text = page && verifiedPassage(entry, path, page)?.text.slice(0, MAX_SNIPPET_CHARS);
		if (!text || !materialMatch(text, conceptLabel) || !await deps.sourceStillBound?.(id)) throw stale;
		return text;
	};
	const adoptedText = await readCurrent().catch(() => undefined);
	if (source.kind !== "model_knowledge" && !adoptedText) {
		return failure(409, "material_changed", "课程资料已变化、脱绑或不可检索，请重新选择。未请求模型。");
	}

	// Even explicit model-only generation must still target the same course.
	// Report archive state with its own code instead of conflating it with a course change.
	if (deps.sessionWritable && !await deps.sessionWritable()) {
		return failure(409, "session_archived", "该会话已归档，仅供查看；恢复会话后才能继续出题。");
	}
	if (!deps.sessionExists(sessionId) || (deps.courseStillCurrent && !await deps.courseStillCurrent())) {
		return failure(409, "course_changed", "当前会话所属课程已改变或不可用，未请求模型。");
	}
	// 6. Generate and validate. Any failure here writes nothing.
	const generation = await generateQuestion(
		{ complete: deps.complete, now: deps.now },
		{
			concept_label: conceptLabel,
			course_title: deps.courseId ? deps.courseTitle : undefined,
			concept_id: request.concept_id,
			...(request.goal_id ? { goal_id: request.goal_id } : {}),
			...(request.kind ? { kind: request.kind } : {}),
			knowledge: selection.source,
			snippet_text: adoptedText,
			snippet_title: selection.source.kind === "model_knowledge" ? undefined : selection.source.snippet.page_path,
			// E5.2-B1-Final F04: the target is written by the server's resolution,
			// never by the request or the model. Ordinary practice omits it, so the
			// generator cannot invent a repair condition.
			...(repairTarget
				? {
					misconception: {
						target_description: repairTarget.description,
						verification_goal: "检查学习者是否已经用正确概念取代这条错误认知，而不是复述它。",
						// E5.2-B2-B1: the plan is bound to this B1 identity; the model
						// may propose indicators, never another target.
						target_id: repairTarget.misconception_id,
					},
				}
				: {}),
		},
	);
	if (!generation.ok) {
		const status = generation.code === "model_not_ready" ? 503
			: generation.code === "model_timeout" || generation.code === "model_aborted" ? 503
				: generation.code === "model_error" || generation.code === "empty_output" ? 502
					: 422;
		return failure(status, generation.code, generation.message, { code: generation.code });
	}

	// 6b. E5.2-B2-B1: a verification question must carry a plan bound to the same
	//     target and question. The generator already refuses a missing proposal;
	//     this is the cross-check that no plan can be frozen against another
	//     target or another question identity.
	if (repairTarget) {
		const plan = generation.question.diagnostic_plan;
		if (!plan) {
			return failure(422, "diagnostic_plan_missing", "正式验证题没有生成专项诊断计划，未保存题目。", { code: "invalid_output" });
		}
		// E5.2-B2-B1-R1 (F03): the same shared rule the record read applies —
		// target identity, target description snapshot, question identity and
		// question kind. One rule, three boundaries (commit / read / scoring).
		const binding = validateQuestionDiagnosticBinding({
			question_id: generation.question.question_id,
			question_version: generation.question.question_version,
			kind: generation.question.kind,
			diagnostic_plan: plan,
			repair_target: repairTarget,
		});
		if (!binding.ok) {
			return failure(422, "diagnostic_plan_mismatch", `专项诊断计划与验证目标或题目不一致（${binding.reason}），未保存题目。`, { code: "invalid_output" });
		}
	}

	// 7. E5.2-B1: the model call above may have taken seconds. Re-check the
	//    confirmed target before freezing it; a target that stopped resolving
	//    (deleted, re-attributed, polluted, description changed) must not be
	//    written into a formal verification question.
	if (repairTarget && deps.revalidateRepairTarget) {
		const recheck = await deps.revalidateRepairTarget(repairTarget);
		if (!recheck.ok) {
			return failure(409, recheck.code, recheck.message);
		}
		repairTarget = recheck.target;
	}

	// 8. Commit inside the record store's serialized write boundary.
	//
	// E5.2-B1-G11: the archive flag lives in its own file and has its own queue.
	// Taking that queue around the commit makes "archive" and "commit a new
	// question" mutually exclusive in this process: whichever lands first wins,
	// and the later one observes it (archive-then-commit → 409; commit-then-archive
	// → the question is legal history). The lock is held only here — never across
	// the model call above — so a slow generation cannot block archiving.
	const question = toLearningQuestion(generation.question, request, deps.courseId, conceptLabel, repairTarget);
	const commit = () => deps.learningRecordStore.commitQuestion(sessionId, {
		requestId: request.request_id,
		fingerprint,
		expectedRevision: request.expected_revision,
		question,
		...(request.after_attempt_id ? { afterAttemptId: request.after_attempt_id } : {}),
		// Inside the record lock: a target switched while the model was
		// writing wins, and this stale request publishes nothing.
		...(repairOfferId ? { expectedRepairOfferId: repairOfferId } : {}),
		sessionExists: () => deps.sessionExists(sessionId),
		sessionWritable: async () => {
			if (deps.sessionWritable && !await deps.sessionWritable()) return false;
			if (deps.courseStillCurrent && !await deps.courseStillCurrent()) return false;
			// After the store's replay check, while still inside its write boundary.
			if (source.kind !== "model_knowledge") {
				const current = await readCurrent().catch(() => undefined);
				if (!current || current !== adoptedText) throw stale;
			}
			return true;
		},
	});
	try {
		const committed = deps.withWriteEligibilityLock ? await deps.withWriteEligibilityLock(commit) : await commit();
		return {
			ok: true,
			created: committed.created,
			record: committed.record,
			question: committed.question,
			publicQuestion: publicQuestion(committed.question),
			knowledge: committed.question.knowledge?.kind === "model_knowledge" ? "model_knowledge" : "l2_document",
		};
	} catch (err) {
		if (err === stale) return failure(409, "material_changed", "生成时课程资料已变化或脱绑，本次题目未保存。");
		return err instanceof LearningRecordError
			? mapRecordError(err)
			: failure(503, "learning_unavailable", "学习记录暂时不可用。");
	}
}

function toLearningQuestion(
	generated: GeneratedQuestion,
	request: QuestionGenerationRequest,
	courseId?: string | null,
	conceptLabel?: string,
	repairTarget?: MisconceptionRepairTarget,
): LearningQuestion {
	return {
		// E5.2-B2-B1: the plan was assembled inside `generateQuestion` against the
		// identity that was issued there, so it is frozen with the question in the
		// same record write. It is never re-derived at scoring time.
		...(generated.diagnostic_plan ? { diagnostic_plan: generated.diagnostic_plan } : {}),
		question_id: generated.question_id,
		question_version: generated.question_version,
		concept_id: generated.concept_id,
		// E4.6: freeze the learner's own topic name on the question. `concept_id`
		// is a hash, so the L1 projection has no other source for a readable name
		// and would otherwise store the hash and render 「知识点名称待确认」.
		concept_label: conceptLabel ?? request.concept_label,
		...(generated.goal_id ? { goal_id: generated.goal_id } : {}),
		prompt: generated.prompt,
		kind: generated.kind,
		rubric_version: generated.rubric_version,
		rubric: generated.rubric,
		hints: generated.hints,
		reference_answer: generated.reference_answer,
		// E5.2-B3-P1: content identity, computed here and never accepted from the
		// model or the client. `generation.fingerprint` is the *request* identity;
		// two different requests can produce the same exercise, and only this one
		// can tell the misconception fold whether two correct answers used two
		// different items.
		content_fingerprint: questionContentFingerprint(generated.prompt),
		knowledge: generated.knowledge,
		// E5.2-B1: the target comes from the server's own resolution — never from
		// `generated`, whose only contribution is the question text.
		...(repairTarget ? { repair_target: repairTarget } : {}),
		generation: {
			request_id: request.request_id,
			fingerprint: requestFingerprint(request),
			...(request.after_attempt_id ? { after_attempt_id: request.after_attempt_id } : {}),
			...(request.intent === "review" ? { review: true as const } : {}),
			...(courseId ? { course_id: courseId } : {}),
		},
	};
}
