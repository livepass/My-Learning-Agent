import { join } from "node:path";
import { logger } from "../logger.js";
import { FileStoreError, readJsonStrict, removeFile, writeJsonDurable } from "../storage/file-store.js";
import { WriterLockError, acquireWriterLock, type WriterLockHandle } from "../storage/writer-lock.js";
import { SessionMetaStore, type SessionLearningProjection } from "../shared/session-meta-store.js";
import { advanceCheckpointForAttempt, assertSameAttempt, canCommitNextQuestion, LearningContractError, nextQuestionRejectionMessage, publicQuestion, learningRecoveryAction, validateDiagnosisBinding, validateQuestionDiagnosticBinding, type LearningRecoveryAction } from "./contracts.js";
import { isCurrentRepairOffer, withTeachingOffer } from "./repair-target.js";
import { explainAttemptDiagnosis, type EvidenceQualification } from "./misconception-evidence.js";
import type {
	LearningAttempt,
	LearningAttemptProgress,
	LearningCheckpoint,
	LearningEvent,
	LearningQuestion,
	LearningQuestionRef,
	LearningSessionRecord,
	MisconceptionRepairOffer,
	MisconceptionRepairTarget,
	PublicLearningQuestion,
	PublicMisconceptionDiagnosis,
	ValidatedLearningAssessment,
} from "../memory/learner/types.js";

/**
 * Single owner of the authoritative learning-session record.
 *
 * One `LearningSessionRecord` per learning session, persisted at
 * `<dataDir>/learning/<sessionId>.json` by whole-file atomic replace. This is
 * the *authoritative* copy; the `learning` field inside `sessions/meta.json`
 * (owned by `SessionMetaStore`) is only a rebuildable projection of it, never a
 * second source of truth. The write order is always authority-first: the record
 * is fsync'd before the projection is refreshed, so a crash between the two is
 * repaired by re-projecting on the next access instead of being silently
 * skipped or double-applied.
 *
 * Concurrency:
 * - in-process read-modify-write is serialised per record file;
 * - cross-process exclusivity comes from the data-directory writer lock
 *   (`storage/writer-lock`), asserted before every write;
 * - optimistic concurrency is enforced on the checkpoint `revision`: an update
 *   carrying a stale `expectedRevision` fails with a conflict instead of
 *   overwriting a newer state.
 *
 * Recovery: the record is written atomically, so an interrupted write leaves
 * either the old or the new complete record, never a torn one. A record whose
 * in-flight work referenced a dead process run is classified by the existing
 * `learningRecoveryAction` state machine in `contracts.ts`, which this store
 * does not re-implement.
 */

export type LearningRecordErrorCode =
	| "RECORD_INVALID"
	| "RECORD_CORRUPT"
	| "RECORD_UNREADABLE"
	| "RECORD_IO"
	| "RECORD_CONFLICT"
	| "RECORD_STATE_INVALID"
	| "RECORD_WRITER_LOCK"
	| "RECORD_LOCK_LOST"
	| "RECORD_CLOSED"
	| "RECORD_NOT_FOUND"
	/**
	 * E5.2-B1-G11: the session still exists but is no longer writable because the
	 * learner manually archived it. Distinct from RECORD_NOT_FOUND on purpose:
	 * the file is there (and its committed history stays readable), only new
	 * writes are refused, and the client needs the archive-specific remedy.
	 */
	| "RECORD_SESSION_ARCHIVED";

export class LearningRecordError extends Error {
	readonly code: LearningRecordErrorCode;
	readonly sessionId?: string;
	readonly currentRevision?: number;

	constructor(code: LearningRecordErrorCode, message: string, options?: { sessionId?: string; currentRevision?: number }) {
		super(message);
		this.name = "LearningRecordError";
		this.code = code;
		this.sessionId = options?.sessionId;
		this.currentRevision = options?.currentRevision;
	}
}

/** Public view: private answer/rubric/hints and internal evaluation state are omitted. */
export interface PublicLearningSessionRecord {
	schema_version: 1;
	checkpoint: PublicCheckpoint;
	questions: PublicLearningQuestion[];
}

/**
 * Public checkpoint. `question` is the identity of the question currently being
 * answered (id + version only) so a client knows what to render; the answer,
 * rubric and hints stay server-side.
 */
export interface PublicCheckpoint {
	revision: number;
	status: LearningCheckpoint["status"];
	step: LearningCheckpoint["step"];
	updated_at: string;
	question?: LearningQuestionRef;
	/** A saved answer awaiting evaluation, if any. Identity only, never its text. */
	pending_attempt_id?: string;
	/** The last attempt successfully finalized into evidence. */
	last_completed_attempt_id?: string;
	/**
	 * How the current question was grounded. Type only: no page path, excerpt,
	 * answer or rubric. Absent for questions written before C1.
	 */
	knowledge?: { kind: "l2_document" | "model_knowledge" };
}

/**
 * Public learning state with the recovery action for an in-flight attempt.
 * `pending_action` is derived from the existing `learningRecoveryAction` state
 * machine and only names the next step — it never leaks the answer, rubric,
 * hints or any internal evaluation payload.
 */
export interface PublicLearningState {
	schema_version: 1;
	checkpoint: PublicCheckpoint;
	questions: PublicLearningQuestion[];
	pending_action?: LearningRecoveryAction;
	/** Minimal public view of the saved attempts (C2). */
	attempts?: PublicAttemptView[];
}

/**
 * Public view of one saved answer and its evaluation state.
 *
 * Exposes exactly what the learner needs to resume: their own answer, the
 * evaluation stage, the persisted assessment (or failure + retryability), and
 * `unknown_reason`. It never carries the reference answer, the private rubric
 * weights, the adopted knowledge excerpt, or the raw model reply.
 */
export interface PublicAttemptView {
	attempt_id: string;
	question_id: string;
	question_version: string;
	/** The learner's own answer, verbatim — resumable after a refresh/restart. */
	answer: string;
	accepted_at: string;
	/** Durable evaluation stage. */
	stage: LearningAttempt["progress"]["stage"];
	/** Present once evaluated; never the reference answer or rubric weights. */
	assessment?: {
		result: ValidatedLearningAssessment["result"];
		score?: number;
		feedback: string;
		unknown_reason?: string;
		criteria: { criterion_id: string; judgment: string; explanation: string }[];
	};
	/** Present when evaluation failed; `retryable` reflects the remaining budget. */
	failure?: { code: string; message: string };
	/**
	 * E5.2-B2-B1: the independent diagnosis, present only when the question froze
	 * a plan and the evaluation produced one. Only the verdict and its wording
	 * are exposed — never indicator ids, group structure or the answer hash.
	 */
	diagnosis?: PublicMisconceptionDiagnosis;
	/**
	 * E5.2-B3-P4: why this answer does or does not count as independent repair
	 * evidence. Derived from the fold's own classification, never from the score:
	 * a high score with a revealed answer is still exposure.
	 */
	evidence?: {
		qualification: EvidenceQualification;
		can_count_as_independent: boolean;
	};
	/**
	 * E5.2-B3-P4: the learner's own hint/answer exposure for this question.
	 *
	 * The learner may be told "you used a hint" or "you revealed the answer":
	 * that is a fact about what they did, and it is what decides whether a
	 * correct answer counts as independent repair evidence. The hint *text*
	 * and the reference answer stay private, so this is three flags, not the
	 * snapshot the server keeps.
	 */
	exposure: { hint_used: boolean; answer_revealed: boolean };
	retryable: boolean;
	evaluation_attempts: number;
}

/**
 * Project one attempt to its public view. `retryable` is derived from the
 * remaining budget, not from the caller, so a tampered client cannot claim it
 * may retry a failed evaluation it has already exhausted.
 */
function publicAttemptView(attempt: LearningAttempt, maxEvaluationAttempts: number): PublicAttemptView {
	const base: PublicAttemptView = {
		attempt_id: attempt.attempt_id,
		question_id: attempt.question_id,
		question_version: attempt.question_version,
		answer: attempt.answer,
		accepted_at: attempt.accepted_at,
		stage: attempt.progress.stage,
		exposure: {
			hint_used: attempt.hints.hint_level > 0,
			answer_revealed: attempt.hints.answer_revealed || attempt.hints.hint_level === 3,
		},
		retryable: attempt.progress.stage === "evaluation_failed" && attempt.evaluation_attempts < maxEvaluationAttempts,
		evaluation_attempts: attempt.evaluation_attempts,
	};
	if (
		attempt.progress.stage === "evaluated" ||
		attempt.progress.stage === "evidence_recorded" ||
		attempt.progress.stage === "profile_projected" ||
		attempt.progress.stage === "completed"
	) {
		const assessment = attempt.progress.assessment;
		base.assessment = {
			result: assessment.result,
			score: assessment.score,
			feedback: assessment.feedback,
			...(assessment.unknown_reason ? { unknown_reason: assessment.unknown_reason } : {}),
			criteria: assessment.criteria.map((item) => ({
				criterion_id: item.criterion_id,
				judgment: item.judgment,
				explanation: item.explanation,
			})),
		};
		if (assessment.diagnosis) {
			base.diagnosis = {
				verdict: assessment.diagnosis.verdict,
				learner_summary: assessment.diagnosis.learner_summary,
			};
			// E5.2-B3-P4: the same classification the fold will apply to the
			// evidence row this attempt produces, so the feedback can say whether
			// the answer counts without a second rule living in the UI.
			const explanation = explainAttemptDiagnosis(attempt, assessment.diagnosis);
			if (explanation) {
				base.evidence = {
					qualification: explanation.qualification,
					can_count_as_independent: explanation.can_count_as_independent,
				};
			}
		}
	} else if (attempt.progress.stage === "evaluation_failed") {
		base.failure = { code: attempt.progress.failure.code, message: attempt.progress.failure.message };
	}
	return base;
}

/** Project the authoritative checkpoint down to its public shape. */
export function publicCheckpoint(record: LearningSessionRecord): PublicCheckpoint {
	const checkpoint = record.checkpoint;
	// Identity only: a ref carries no prompt, rubric, hints or answer.
	const ref = checkpoint.question;
	const current = ref
		? record.questions.find((question) => question.question_id === ref.question_id
			&& question.question_version === ref.question_version)
		: undefined;
	return {
		revision: checkpoint.revision,
		status: checkpoint.status,
		step: checkpoint.step,
		updated_at: checkpoint.updated_at,
		...(ref ? { question: { question_id: ref.question_id, question_version: ref.question_version } } : {}),
		// A pending attempt id lets the client offer "score now"; its answer text,
		// rubric and internal evaluation state stay server-side.
		...(checkpoint.pending_attempt_id ? { pending_attempt_id: checkpoint.pending_attempt_id } : {}),
		...(checkpoint.last_completed_attempt_id ? { last_completed_attempt_id: checkpoint.last_completed_attempt_id } : {}),
		// Source type only, and only when the question recorded one.
		...(current?.knowledge ? { knowledge: { kind: current.knowledge.kind } } : {}),
	};
}

/**
 * True when an attempt already produced formal evidence.
 *
 * Only `evidence_recorded` and its successors count: an accepted answer, an
 * in-flight evaluation or even a bare `evaluated` assessment has not written
 * L1 yet, so none of them is evidence. Used by E4.7 to refuse deleting a course
 * or plan whose B2 trail would be orphaned.
 */
export function recordHasFormalEvidence(record: LearningSessionRecord): boolean {
	return countFormalEvidence(record) > 0;
}

/**
 * How many attempts already produced formal evidence.
 *
 * E4.7-R2: the delete preview shows a per-task count, so the same definition
 * `recordHasFormalEvidence` uses must be countable rather than duplicated.
 */
export function countFormalEvidence(record: LearningSessionRecord): number {
	let count = 0;
	for (const attempt of record.attempts) {
		const stage = attempt.progress.stage;
		if (stage === "evidence_recorded" || stage === "profile_projected" || stage === "completed") {
			count += 1;
		}
	}
	return count;
}

export interface LearningRecordStoreOptions {
	/** Parent data directory (the same one SessionMetaStore keys on). */
	dataDir: string;
	/** Projection sink: the authoritative record is written first, then this. */
	metaStore: SessionMetaStore;
	/** Optional lock handle from a process that already owns the writer lock. */
	lock?: WriterLockHandle;
	/** Injectable clock for deterministic tests. */
	now?: () => Date;
}

const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function assertSessionId(sessionId: string): void {
	if (!sessionId || sessionId.includes("/") || sessionId.includes("\\") || RESERVED_KEYS.has(sessionId)) {
		throw new LearningRecordError("RECORD_INVALID", "学习会话 ID 不合法");
	}
}

function mapFileStoreError(err: unknown): LearningRecordError {
	if (err instanceof FileStoreError) {
		if (err.code === "FILE_CORRUPT") return new LearningRecordError("RECORD_CORRUPT", "学习记录不是合法 JSON，已停止写入");
		if (err.code === "FILE_UNREADABLE") return new LearningRecordError("RECORD_UNREADABLE", "学习记录读取失败");
		return new LearningRecordError("RECORD_IO", "学习记录写入失败");
	}
	if (err instanceof LearningRecordError) return err;
	logger.warn({ err }, "unexpected learning record store failure");
	return new LearningRecordError("RECORD_IO", "学习记录操作失败");
}

function mapLockError(err: unknown): LearningRecordError {
	if (err instanceof WriterLockError) {
		if (err.code === "WRITER_LOCK_HELD") return new LearningRecordError("RECORD_WRITER_LOCK", "数据目录已被另一个进程写入");
		if (err.code === "WRITER_LOCK_LOST") return new LearningRecordError("RECORD_LOCK_LOST", "写入权已丢失，已停止写入");
		return new LearningRecordError("RECORD_WRITER_LOCK", "写入锁不可用，已停止写入");
	}
	logger.warn({ err }, "failed to acquire learning record writer lock");
	return new LearningRecordError("RECORD_WRITER_LOCK", "无法取得写入权");
}

/** A projection is a small, stable summary of the checkpoint. */
function projectionOf(record: LearningSessionRecord): SessionLearningProjection {
	return {
		schema_version: record.schema_version,
		session_id: record.checkpoint.session_id,
		revision: record.checkpoint.revision,
		status: record.checkpoint.status,
		step: record.checkpoint.step,
		pending_attempt_id: record.checkpoint.pending_attempt_id ?? null,
		last_completed_attempt_id: record.checkpoint.last_completed_attempt_id ?? null,
		updated_at: record.checkpoint.updated_at,
	};
}

const CHECKPOINT_STATUSES = new Set(["active", "paused", "completed"]);
const CHECKPOINT_STEPS = new Set(["conversation", "awaiting_answer", "feedback"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateQuestionRef(ref: unknown, context: string): void {
	if (!isPlainObject(ref) || typeof ref.question_id !== "string" || !ref.question_id
		|| typeof ref.question_version !== "string" || !ref.question_version) {
		throw new LearningRecordError("RECORD_CORRUPT", `学习记录${context}中的题目引用不合法`);
	}
}

/**
 * E5.2-B1: the frozen/pending repair target must be structurally complete.
 *
 * A half-written target would be frozen into a question and later read by B2/B3,
 * so an unreadable one stops the store instead of being served as `undefined`.
 */
function validateRepairTarget(value: unknown, context: string): void {
	const target = value as Record<string, unknown> | null;
	if (!isPlainObject(target)
		|| target.target_version !== 1
		|| typeof target.misconception_id !== "string" || !target.misconception_id
		|| typeof target.concept_id !== "string" || !target.concept_id
		|| typeof target.course_id !== "string" || !target.course_id
		|| typeof target.description !== "string" || !target.description.trim()
		|| typeof target.confirmed_at !== "string" || !target.confirmed_at
		|| !Number.isSafeInteger(target.profile_version)
		|| !["learner_selected", "agent_proposed"].includes(String(target.source))) {
		throw new LearningRecordError("RECORD_CORRUPT", `学习记录${context}中的验证目标结构非法`);
	}
}

/**
 * E5.2-B1-Final F02: a teaching claim/offer must name the turn that produced it.
 *
 * Only the offer adds the completion instant; the claim never has one, so a
 * crashed turn cannot be read as a completed lesson.
 */
function validateTeachingOffer(value: unknown, context: string, completed: boolean): void {
	validateRepairTarget(value, context);
	const offer = value as Record<string, unknown>;
	if (typeof offer.offer_id !== "string" || !offer.offer_id
		|| typeof offer.teaching_execution_id !== "string" || !offer.teaching_execution_id
		|| typeof offer.teaching_session_id !== "string" || !offer.teaching_session_id) {
		throw new LearningRecordError("RECORD_CORRUPT", `学习记录${context}中的教学邀请结构非法`);
	}
	if (completed && (typeof offer.teaching_completed_at !== "string" || !offer.teaching_completed_at)) {
		throw new LearningRecordError("RECORD_CORRUPT", `学习记录${context}缺少教学完成时间`);
	}
}

/**
 * Structural validation of the authoritative record. A corrupt record must
 * surface a clear error and must never be silently replaced with an empty one
 * or overwritten (callers throw before any write path is reached).
 */
function validateRecord(value: unknown): LearningSessionRecord {
	if (!isPlainObject(value)) {
		throw new LearningRecordError("RECORD_CORRUPT", "学习记录不是对象");
	}
	const record = value as unknown as LearningSessionRecord;
	if (record.schema_version !== 1) {
		throw new LearningRecordError("RECORD_CORRUPT", "学习记录 schema_version 不受支持");
	}
	const cp = record.checkpoint;
	if (!isPlainObject(cp) || cp.schema_version !== 1) {
		throw new LearningRecordError("RECORD_CORRUPT", "学习检查点结构不受支持");
	}
	// session_id must match the file's session; the store asserts it on read.
	if (typeof cp.session_id !== "string" || !cp.session_id) {
		throw new LearningRecordError("RECORD_CORRUPT", "学习检查点缺少 session_id");
	}
	if (!Number.isSafeInteger(cp.revision) || cp.revision < 0) {
		throw new LearningRecordError("RECORD_CORRUPT", "学习检查点 revision 不是非负安全整数");
	}
	if (!CHECKPOINT_STATUSES.has(cp.status)) {
		throw new LearningRecordError("RECORD_CORRUPT", `学习检查点 status 非法: ${String(cp.status)}`);
	}
	if (!CHECKPOINT_STEPS.has(cp.step)) {
		throw new LearningRecordError("RECORD_CORRUPT", `学习检查点 step 非法: ${String(cp.step)}`);
	}
	if (!Number.isSafeInteger(cp.exposure_sequence) || cp.exposure_sequence < 0) {
		throw new LearningRecordError("RECORD_CORRUPT", "学习检查点 exposure_sequence 非法");
	}
	if (typeof cp.updated_at !== "string" || !cp.updated_at) {
		throw new LearningRecordError("RECORD_CORRUPT", "学习检查点缺少 updated_at");
	}
	// Optional question ref must be internally consistent when present.
	if (cp.question !== undefined && cp.question !== null) {
		validateQuestionRef(cp.question, "检查点");
	}
	if (!Array.isArray(record.questions) || !Array.isArray(record.exposures) || !Array.isArray(record.attempts)) {
		throw new LearningRecordError("RECORD_CORRUPT", "学习记录的 questions/exposures/attempts 必须是数组");
	}
	// Every saved question must carry the required public + private fields.
	const questionIds = new Set<string>();
	for (const question of record.questions) {
		if (!isPlainObject(question) || typeof question.question_id !== "string" || !question.question_id
			|| typeof question.question_version !== "string" || !question.question_version
			|| typeof question.prompt !== "string" || !Array.isArray(question.rubric)
			|| !Array.isArray(question.hints) || typeof question.reference_answer !== "string") {
			throw new LearningRecordError("RECORD_CORRUPT", "学习记录中存在结构非法的题目");
		}
		// E5.2-B1: a frozen repair target must be readable, never half-written.
		if (question.repair_target !== undefined) {
			validateRepairTarget(question.repair_target, "题目");
		}
		// E5.2-B2-B1 / R1 (F03): a frozen plan is optional (ordinary and pre-B2-B1
		// questions have none), but when present it must be structurally sound and
		// bound to this very question **and** to its repair target. An unsupported
		// version is refused here rather than silently ignored, so a newer plan can
		// never be read as "no plan". The rule itself lives in `contracts.ts` so the
		// commit, the read and the scoring snapshot cannot drift apart.
		const planBinding = validateQuestionDiagnosticBinding(question as LearningQuestion);
		if (!planBinding.ok) {
			throw new LearningRecordError("RECORD_CORRUPT", `学习记录中的诊断计划与题目绑定异常: ${planBinding.reason}`);
		}
		const key = `${question.question_id}@${question.question_version}`;
		if (questionIds.has(key)) {
			throw new LearningRecordError("RECORD_CORRUPT", "学习记录中存在重复的题目版本");
		}
		questionIds.add(key);
	}
	// E5.2-B1: the pending target is written by the offer endpoint only.
	if (record.pending_repair_target !== undefined) {
		validateRepairTarget(record.pending_repair_target, "待验证目标");
		if (typeof (record.pending_repair_target as { offer_id?: unknown }).offer_id !== "string") {
			throw new LearningRecordError("RECORD_CORRUPT", "待验证目标缺少 offer_id");
		}
	}
	// E5.2-B1-Final F02: the teaching claim exists only while a turn runs; the
	// offer exists only after that turn was confirmed completed.
	if (record.pending_teaching_target !== undefined) {
		validateTeachingOffer(record.pending_teaching_target, "进行中的教学", false);
	}
	if (record.teaching_offer !== undefined) {
		validateTeachingOffer(record.teaching_offer, "教学邀请", true);
	}
	// The checkpoint's question ref, when present, must resolve to a saved question.
	if (cp.question) {
		const ref = cp.question as LearningQuestionRef;
		if (!questionIds.has(`${ref.question_id}@${ref.question_version}`)) {
			throw new LearningRecordError("RECORD_CORRUPT", "检查点引用的题目未在记录中保存");
		}
	}
	// pending_attempt_id, when present, must reference a saved attempt.
	if (cp.pending_attempt_id) {
		if (!record.attempts.some((attempt) => attempt.attempt_id === cp.pending_attempt_id)) {
			throw new LearningRecordError("RECORD_CORRUPT", "检查点引用的待处理作答不存在");
		}
	}
	// E5.2-B2-B1-R1 (F03): a saved diagnosis must describe this attempt and the
	// exact answer it was derived from. A mismatch is corruption, never a reason
	// to substitute the current target or re-hash the answer.
	for (const attempt of record.attempts) {
		if (!isPlainObject(attempt) || !isPlainObject(attempt.progress)) continue;
		const progress = attempt.progress as Record<string, unknown>;
		const assessment = progress.assessment;
		if (!isPlainObject(assessment) || assessment.diagnosis === undefined) continue;
		const binding = validateDiagnosisBinding(
			attempt as Parameters<typeof validateDiagnosisBinding>[0],
			assessment.diagnosis as Parameters<typeof validateDiagnosisBinding>[1],
		);
		if (!binding.ok) {
			throw new LearningRecordError("RECORD_CORRUPT", `学习记录中的专项诊断绑定异常: ${binding.reason}`);
		}
	}
	return record;
}

// One serialization queue per record file, shared by every instance in-process.
const fileQueues = new Map<string, Promise<unknown>>();

function runExclusive<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
	const previous = fileQueues.get(filePath) ?? Promise.resolve();
	const run = previous.then(fn, fn);
	const tail = run.then(() => undefined, () => undefined);
	fileQueues.set(filePath, tail);
	void tail.finally(() => {
		if (fileQueues.get(filePath) === tail) fileQueues.delete(filePath);
	});
	return run;
}

export class LearningRecordStore {
	readonly dataDir: string;
	readonly dir: string;

	private readonly metaStore: SessionMetaStore;
	private readonly injectedLock?: WriterLockHandle;
	private ownLock?: WriterLockHandle;
	private readonly now: () => Date;
	private closed = false;

	constructor(options: LearningRecordStoreOptions) {
		this.dataDir = options.dataDir;
		this.dir = join(options.dataDir, "learning");
		this.metaStore = options.metaStore;
		this.injectedLock = options.lock;
		this.now = options.now ?? (() => new Date());
	}

	private filePath(sessionId: string): string {
		return join(this.dir, `${sessionId}.json`);
	}

	/** Read the authoritative record. Missing → undefined; corrupt → throws. */
	async get(sessionId: string): Promise<LearningSessionRecord | undefined> {
		assertSessionId(sessionId);
		const read = await readJsonStrict<LearningSessionRecord>(this.filePath(sessionId)).catch((err: unknown) => {
			throw mapFileStoreError(err);
		});
		if (!read.found) return undefined;
		const record = validateRecord(read.value);
		// The record must belong to the session it is filed under; a mismatch is
		// corruption, not a benign "wrong file".
		if (record.checkpoint.session_id !== sessionId) {
			throw new LearningRecordError("RECORD_CORRUPT", "学习记录 session_id 与文件所属会话不一致", { sessionId });
		}
		return record;
	}

	/**
	 * Read the public view: private answer/rubric/hints and internal evaluation
	 * are omitted. Unlike `recoverState`, this does not derive a recovery action
	 * and does not touch the projection.
	 */
	async publicView(sessionId: string): Promise<PublicLearningSessionRecord | undefined> {
		const record = await this.get(sessionId);
		if (!record) return undefined;
		return {
			schema_version: 1,
			checkpoint: publicCheckpoint(record),
			questions: record.questions.map(publicQuestion),
		};
	}

	/**
	 * Read the authoritative record, rebuild a stale projection, and derive the
	 * public learning state plus the recovery action for any in-flight attempt.
	 *
	 * - The projection is refreshed only when the meta projection's revision lags
	 *   the authoritative checkpoint (no pointless write when they already agree).
	 * - The recovery action reuses `learningRecoveryAction` unchanged; this method
	 *   only names the next step and performs no scoring/evidence work (that is a
	 *   later package).
	 * - When this process does not hold the writer lock, reading still works and
	 *   the projection repair is skipped rather than forcing a takeover.
	 */
	async recoverState(
		sessionId: string,
		options: { processRunId: string; maxEvaluationAttempts: number },
	): Promise<PublicLearningState | undefined> {
		// Read + repair under the same per-record queue every writer uses, so the
		// snapshot we project is always the newest committed record. A stale
		// snapshot can therefore never be written back over a newer checkpoint.
		const record = await this.repairAndRead(sessionId);
		if (!record) return undefined;

		const pendingAttemptId = record.checkpoint.pending_attempt_id;
		const pending = pendingAttemptId
			? record.attempts.find((attempt) => attempt.attempt_id === pendingAttemptId)
			: undefined;

		const state: PublicLearningState = {
			schema_version: 1,
			checkpoint: publicCheckpoint(record),
			questions: record.questions.map(publicQuestion),
			// Minimal public attempt views so the learner can resume their own
			// answer and its evaluation state across refresh/restart.
			...(record.attempts.length > 0 ? {
				attempts: record.attempts.map((attempt) => publicAttemptView(attempt, options.maxEvaluationAttempts)),
			} : {}),
		};
		if (pending) {
			state.pending_action = learningRecoveryAction(pending, options.processRunId, options.maxEvaluationAttempts);
		}
		return state;
	}

	/**
	 * Serialize the read-and-repair with every writer on this record, then project
	 * only if the meta projection is stale. Returns the fresh authoritative record
	 * so the caller's public state matches what was projected.
	 */
	private async repairAndRead(sessionId: string): Promise<LearningSessionRecord | undefined> {
		if (this.closed) return this.get(sessionId);
		return runExclusive(this.filePath(sessionId), async () => {
			// A read-only process that cannot take the lock still returns the
			// newest record; it just does not repair the projection.
			const canRepair = this.injectedLock !== undefined || this.ownLock !== undefined || await this.canAcquireForRepair();
			const fresh = await this.get(sessionId);
			if (!fresh || !canRepair) return fresh;
			const metaEntry = await this.metaStore.get(sessionId);
			const projectedRevision = (metaEntry?.learning as { revision?: number } | undefined)?.revision;
			// Already consistent: no write, no revision churn.
			if (projectedRevision === fresh.checkpoint.revision) return fresh;
			// Monotonic guard inside the meta write boundary: even a racing older
			// projection can never lower the stored revision.
			await this.metaStore.setLearningProjection(sessionId, projectionOf(fresh), {
				onlyIfNewerLearningRevision: true,
			}).catch((err: unknown) => {
				logger.warn({ err, sessionId }, "learning projection repair failed (recoverable)");
			});
			return fresh;
		});
	}

	/** Best-effort: acquire the writer lock only if it is currently free. */
	private async canAcquireForRepair(): Promise<boolean> {
		try {
			this.ownLock = await acquireWriterLock(this.dataDir);
			return true;
		} catch {
			return false;
		}
	}

	/**
	 * Idempotently create the initial record for a session.
	 *
	 * When a record already exists it is returned unchanged: no revision bump, no
	 * checkpoint mutation, no `updated_at` rewrite. `goalId` is only applied to a
	 * record created here, never to an existing one (the goal is a creation-time
	 * hint, not an update). Concurrent creators serialize on the per-file queue,
	 * so exactly one of them wins and the others observe the winner's record.
	 */
	async create(sessionId: string, options?: { goalId?: string; sessionExists?: () => boolean }): Promise<LearningSessionRecord> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			const existing = await this.get(sessionId);
			if (existing) return existing;
			// Evaluated inside the write boundary: initialising a record for a
			// session deleted concurrently must fail instead of resurrecting it.
			if (options?.sessionExists && !options.sessionExists()) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "会话不存在，无法创建学习记录", { sessionId });
			}
			const record: LearningSessionRecord = {
				schema_version: 1,
				checkpoint: {
					schema_version: 1,
					session_id: sessionId,
					revision: 1,
					status: "active",
					step: "conversation",
					...(options?.goalId ? { goal_id: options.goalId } : {}),
					exposure_sequence: 0,
					updated_at: this.now().toISOString(),
				},
				questions: [],
				exposures: [],
				attempts: [],
			};
			await writeJsonDurable(filePath, record).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			await this.refreshProjection(sessionId, record).catch((err: unknown) => {
				logger.warn({ err, sessionId }, "learning projection refresh failed (recoverable)");
			});
			return record;
		});
	}

	/**
	 * Serialized read-modify-write of the authoritative record, then a projection
	 * refresh. `expectedRevision` is the checkpoint revision the caller last saw;
	 * when the on-disk record disagrees the update aborts with RECORD_CONFLICT and
	 * nothing is written (stale requests never overwrite newer state).
	 *
	 * The mutator receives the record and returns `false` to skip persistence
	 * (still validates the revision). On success the record is fsync'd, its
	 * checkpoint revision is bumped, and the meta projection is refreshed.
	 */
	async update(
		sessionId: string,
		expectedRevision: number | undefined,
		mutate: (record: LearningSessionRecord) => boolean | void,
	): Promise<LearningSessionRecord> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			const existing = await this.get(sessionId);
			const currentRevision = existing?.checkpoint.revision ?? 0;
			if (expectedRevision !== undefined && expectedRevision !== currentRevision) {
				throw new LearningRecordError("RECORD_CONFLICT", "学习检查点已被更新，请重新加载", { sessionId, currentRevision });
			}
			const record: LearningSessionRecord = existing ?? {
				schema_version: 1,
				checkpoint: {
					schema_version: 1,
					session_id: sessionId,
					revision: 0,
					status: "active",
					step: "conversation",
					exposure_sequence: 0,
					updated_at: this.now().toISOString(),
				},
				questions: [],
				exposures: [],
				attempts: [],
			};
			const changed = mutate(record);
			if (changed === false) return record;

			record.checkpoint.revision += 1;
			record.checkpoint.updated_at = this.now().toISOString();
			await writeJsonDurable(filePath, record).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			// Authority first, projection second. A crash here leaves a newer
			// authoritative record with a stale projection; the next access
			// re-projects and converges.
			await this.refreshProjection(sessionId, record).catch((err: unknown) => {
				logger.warn({ err, sessionId }, "learning projection refresh failed (recoverable)");
			});
			return record;
		});
	}

	/**
	 * E5.2-B1: store (or clear) the confirmed repair target of this session.
	 *
	 * This is not a checkpoint transition: questions, attempts and the revision
	 * are untouched, so an idempotent question retry keeps working and a target
	 * confirmation never looks like progress. The record is created when it does
	 * not exist yet — confirming a target is the first write of a verification
	 * flow, and requiring a separate init call would only add a round trip.
	 */
	async setPendingRepairTarget(
		sessionId: string,
		offer: MisconceptionRepairOffer | null,
		options?: { sessionExists?: () => boolean },
	): Promise<LearningSessionRecord> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			if (options?.sessionExists && !options.sessionExists()) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "会话不存在，无法确认验证目标", { sessionId });
			}
			const existing = await this.get(sessionId);
			const record: LearningSessionRecord = existing ?? {
				schema_version: 1,
				checkpoint: {
					schema_version: 1,
					session_id: sessionId,
					revision: 1,
					status: "active",
					step: "conversation",
					exposure_sequence: 0,
					updated_at: this.now().toISOString(),
				},
				questions: [],
				exposures: [],
				attempts: [],
			};
			const unchanged = offer
				? record.pending_repair_target?.offer_id === offer.offer_id
				: record.pending_repair_target === undefined;
			if (unchanged) return record;
			if (offer) record.pending_repair_target = offer;
			else delete record.pending_repair_target;
			await writeJsonDurable(filePath, record).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			await this.refreshProjection(sessionId, record).catch((err: unknown) => {
				logger.warn({ err, sessionId }, "learning projection refresh failed (recoverable)");
			});
			return record;
		});
	}

	/**
	 * E5.2-B1-Final F02: remember the target of a teaching turn that is about to
	 * start. No record is created here — a conversation that never initialised
	 * learning simply has no formal teaching target.
	 */
	async beginTeachingTarget(
		sessionId: string,
		input: { executionId: string; target: MisconceptionRepairTarget },
		options?: { sessionExists?: () => boolean },
	): Promise<LearningSessionRecord | null> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			if (options?.sessionExists && !options.sessionExists()) return null;
			const existing = await this.get(sessionId);
			if (!existing) return null;
			const claim = withTeachingOffer(sessionId, input.executionId, input.target);
			if (existing.pending_teaching_target?.offer_id === claim.offer_id) return existing;
			existing.pending_teaching_target = claim;
			await writeJsonDurable(filePath, existing).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			return existing;
		});
	}

	/**
	 * E5.2-B1-Final F02: the turn finished and its history was confirmed. Only
	 * here does a verification invitation come into existence.
	 */
	async completeTeachingTarget(
		sessionId: string,
		executionId: string,
	): Promise<LearningSessionRecord | null> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			const existing = await this.get(sessionId);
			if (!existing) return null;
			const claim = existing.pending_teaching_target;
			if (!claim || claim.teaching_execution_id !== executionId) return existing;
			existing.teaching_offer = {
				...claim,
				teaching_completed_at: this.now().toISOString(),
			};
			delete existing.pending_teaching_target;
			await writeJsonDurable(filePath, existing).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			return existing;
		});
	}

	/** E5.2-B1-Final F02: a failed, aborted or unpersisted turn leaves no offer. */
	async abandonTeachingTarget(
		sessionId: string,
		executionId: string,
	): Promise<LearningSessionRecord | null> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			const existing = await this.get(sessionId);
			if (!existing) return null;
			if (existing.pending_teaching_target?.teaching_execution_id !== executionId) return existing;
			delete existing.pending_teaching_target;
			await writeJsonDurable(filePath, existing).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			return existing;
		});
	}

	/**
	 * Commit a generated question and advance the checkpoint — one atomic write.
	 *
	 * Ordering matters and is enforced here, inside the same per-record queue and
	 * writer lock every other write uses:
	 *
	 * 1. the record must exist (a deleted session is never recreated);
	 * 2. an already-committed `requestId` short-circuits *before* the revision
	 *    check, so a legitimate retry with a stale `expectedRevision` still gets
	 *    its own question back instead of a spurious conflict;
	 * 3. the same `requestId` with a different fingerprint is a conflict — the
	 *    old question is never silently reused for a different request;
	 * 4. otherwise `expectedRevision` must match and the checkpoint must still
	 *    allow a new question (`active` + `conversation` + nothing pending).
	 *
	 * On success exactly one question is appended and the revision advances by
	 * one. `exposures`/`attempts` are untouched: C1 generates questions, it does
	 * not record answers or evidence.
	 */
	async commitQuestion(
		sessionId: string,
		input: {
			requestId: string;
			fingerprint: string;
			expectedRevision: number;
			question: LearningQuestion;
			/**
			 * C4: the completed attempt this question continues from. Optional for
			 * the first question of a session; mandatory once the checkpoint is at
			 * `feedback`.
			 */
			afterAttemptId?: string;
			/**
			 * E5.2-B1-Final F03: the confirmation this question was generated for.
			 * Checked inside the write boundary, so a switch to another target that
			 * landed while the model was writing wins over the stale request.
			 */
			expectedRepairOfferId?: string;
			/** Evaluated inside the write boundary so a concurrent delete wins. */
			sessionExists: () => boolean;
			/**
			 * E5.2-B1-G11: existence is not write eligibility. An archived session
			 * still has its file and its committed history, but a new question must
			 * not be appended. Evaluated inside the write boundary, next to
			 * `sessionExists`, so the decision uses the same serialized state as the
			 * append. Callers that need to close the archive/commit window entirely
			 * must also serialize the archive write against this call (see
			 * `withWriteEligibilityLock` in the question service).
			 *
			 * May be async: the authoritative archive flag is read through the async
			 * file-store API (request paths must not use sync file IO).
			 */
			sessionWritable?: () => boolean | Promise<boolean>;
		},
	): Promise<{ record: LearningSessionRecord; question: LearningQuestion; created: boolean }> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			const existing = await this.get(sessionId);
			if (!existing) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "学习记录不存在，请先初始化", { sessionId });
			}
			if (!input.sessionExists()) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "会话不存在，无法保存题目", { sessionId });
			}

			// Idempotency first: a retry must not be judged by its now-stale revision.
			const committed = existing.questions.find(
				(question) => question.generation?.request_id === input.requestId,
			);
			if (committed) {
				if (committed.generation?.fingerprint !== input.fingerprint) {
					throw new LearningRecordError("RECORD_CONFLICT", "该请求 ID 已用于不同的出题请求", {
						sessionId, currentRevision: existing.checkpoint.revision,
					});
				}
				return { record: existing, question: committed, created: false };
			}

			// E5.2-B1-G11: the file exists but the learner archived the session while
			// the model was generating. Existence is not write eligibility, and the
			// replay above writes nothing, so only a *new* question is refused — with
			// the archive-specific code rather than "not found" (history stays readable).
			if (input.sessionWritable && !await input.sessionWritable()) {
				throw new LearningRecordError("RECORD_SESSION_ARCHIVED", "会话已归档，不能保存新题目", { sessionId });
			}

			if (existing.checkpoint.revision !== input.expectedRevision) {
				throw new LearningRecordError("RECORD_CONFLICT", "学习检查点已被更新，请重新加载", {
					sessionId, currentRevision: existing.checkpoint.revision,
				});
			}

			// E5.2-B1-Final F03: the offer is part of this record, so the check and
			// the append share one serialized write. A stale generation request
			// whose target was replaced while the model was running must not
			// publish a question under the old target.
			//
			// E5.2-B3-P2-R1: the exact rule (including "a review target has no
			// teaching invitation") lives in `isCurrentRepairOffer`, the same
			// function the server's post-generation recheck reads. Before this, the
			// commit required both handles unconditionally, so a legal review offer
			// passed every earlier gate and then failed here with 409.
			if (input.expectedRepairOfferId !== undefined
				&& !isCurrentRepairOffer({
					pending: existing.pending_repair_target,
					teaching: existing.teaching_offer,
					expectedOfferId: input.expectedRepairOfferId,
				})) {
				throw new LearningRecordError("RECORD_CONFLICT", "验证目标已切换，本次题目未提交", {
					sessionId, currentRevision: existing.checkpoint.revision,
				});
			}

			// The state machine is shared with the service so both refuse the same
			// shapes: only a fresh `conversation` or a fully completed `feedback`
			// may produce a question. Everything else (paused, completed, mid-answer,
			// mid-evaluation, unrecorded evidence) is refused here, inside the lock,
			// where the final authoritative state is known.
			const decision = canCommitNextQuestion(existing, {
				...(input.afterAttemptId ? { afterAttemptId: input.afterAttemptId } : {}),
			});
			if (!decision.ok) {
				throw new LearningRecordError("RECORD_STATE_INVALID", nextQuestionRejectionMessage(decision.reason), { sessionId });
			}

			// Question identity is immutable history: a new question may never reuse
			// an id already published in this session, not even under a new version.
			if (existing.questions.some((question) => question.question_id === input.question.question_id)) {
				throw new LearningRecordError("RECORD_CONFLICT", "新题目的身份与历史题目冲突", {
					sessionId, currentRevision: existing.checkpoint.revision,
				});
			}

			existing.questions.push(input.question);
			existing.checkpoint.question = {
				question_id: input.question.question_id,
				question_version: input.question.question_version,
			};
			existing.checkpoint.step = "awaiting_answer";
			// `last_completed_attempt_id` deliberately survives: it still points at
			// the attempt that closed the previous question, which is history, not
			// the answer to the new one.
			existing.checkpoint.revision += 1;
			existing.checkpoint.updated_at = this.now().toISOString();

			await writeJsonDurable(filePath, existing).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			// Authority first, projection second (same contract as `update`).
			await this.refreshProjection(sessionId, existing).catch((err: unknown) => {
				logger.warn({ err, sessionId }, "learning projection refresh failed (recoverable)");
			});
			return { record: existing, question: input.question, created: true };
		});
	}

	/**
	 * Save a learner's answer for the current question.
	 *
	 * The attempt is prepared and validated by the caller (via `prepareLearningAttempt`),
	 * but the store re-validates inside the write boundary because the checkpoint
	 * may have moved between validation and commit. Ordering mirrors `commitQuestion`:
	 *
	 * 1. idempotency first — an attempt with the same id short-circuits before the
	 *    revision check, so a retried submit returns its own attempt instead of a
	 *    spurious conflict;
	 * 2. the checkpoint must still be `active` + `awaiting_answer`, its question must
	 *    match, and no other attempt may be pending;
	 * 3. exactly one attempt is appended and `pending_attempt_id` is set, then the
	 *    revision advances once.
	 *
	 * On a replayed id with the same content the existing attempt is returned
	 * unchanged; a different content under the same id throws RECORD_CONFLICT.
	 */
	async commitAttempt(
		sessionId: string,
		input: {
			attempt: LearningAttempt;
			expectedRevision: number;
			/** Evaluated inside the write boundary so a concurrent delete wins. */
			sessionExists: () => boolean;
		},
	): Promise<{ record: LearningSessionRecord; attempt: LearningAttempt; created: boolean }> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			const existing = await this.get(sessionId);
			if (!existing) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "学习记录不存在，请先初始化", { sessionId });
			}
			if (!input.sessionExists()) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "会话不存在，无法保存作答", { sessionId });
			}

			// Idempotency first: a retried submit must not be judged by its stale revision.
			const committed = existing.attempts.find(
				(attempt) => attempt.attempt_id === input.attempt.attempt_id,
			);
			if (committed) {
				// Reuse the contract's idempotency check (session + question + answer):
				// a different submission under the same id is a conflict, never a
				// silent reuse. Its `attempt_conflict` maps to RECORD_CONFLICT here.
				try {
					assertSameAttempt(committed, sessionId, {
						attempt_id: input.attempt.attempt_id,
						question_id: input.attempt.question_id,
						question_version: input.attempt.question_version,
						expected_revision: input.expectedRevision,
						answer: input.attempt.answer,
					});
				} catch (err) {
					if (err instanceof LearningContractError) {
						throw new LearningRecordError("RECORD_CONFLICT", "该作答 ID 已用于不同的提交", {
							sessionId, currentRevision: existing.checkpoint.revision,
						});
					}
					throw err;
				}
				return { record: existing, attempt: committed, created: false };
			}

			if (existing.checkpoint.revision !== input.expectedRevision) {
				throw new LearningRecordError("RECORD_CONFLICT", "学习检查点已被更新，请重新加载", {
					sessionId, currentRevision: existing.checkpoint.revision,
				});
			}
			if (existing.checkpoint.status !== "active") {
				throw new LearningRecordError("RECORD_STATE_INVALID", "学习检查点不是进行中状态，不能提交作答", { sessionId });
			}
			if (existing.checkpoint.step !== "awaiting_answer" || !existing.checkpoint.question) {
				throw new LearningRecordError("RECORD_STATE_INVALID", "当前没有待作答的题目", { sessionId });
			}
			if (existing.checkpoint.pending_attempt_id) {
				throw new LearningRecordError("RECORD_STATE_INVALID", "当前已有待处理的作答", { sessionId });
			}
			const questionRef = existing.checkpoint.question as LearningQuestionRef;
			if (questionRef.question_id !== input.attempt.question_id
				|| questionRef.question_version !== input.attempt.question_version) {
				throw new LearningRecordError("RECORD_STATE_INVALID", "作答对应的题目与当前检查点不一致", { sessionId });
			}

			existing.attempts.push(input.attempt);
			existing.checkpoint.pending_attempt_id = input.attempt.attempt_id;
			existing.checkpoint.revision += 1;
			existing.checkpoint.updated_at = this.now().toISOString();

			await writeJsonDurable(filePath, existing).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			await this.refreshProjection(sessionId, existing).catch((err: unknown) => {
				logger.warn({ err, sessionId }, "learning projection refresh failed (recoverable)");
			});
			return { record: existing, attempt: input.attempt, created: true };
		});
	}

	/**
	 * Mark an answer-saved (or failed) attempt as "evaluating" before the model
	 * call runs. This is the durable "I have started this evaluation" marker that
	 * lets `learningRecoveryAction` tell a dead-process evaluation from a live one.
	 *
	 * Increments `evaluation_attempts` so the retry budget survives a restart.
	 * The caller then calls the model outside the lock and finishes with
	 * `completeEvaluation` / `failEvaluation`.
	 *
	 * This transition is **strict**: it requires an exact `expectedRevision`, so
	 * two concurrent retries serialize and only one can start (the loser sees a
	 * moved revision or an already-`evaluating` stage and gives up).
	 */
	async beginEvaluation(
		sessionId: string,
		attemptId: string,
		input: {
			expectedRevision: number;
			progress: Extract<LearningAttemptProgress, { stage: "evaluating" }>;
		},
	): Promise<LearningSessionRecord> {
		return this.mutateAttempt(sessionId, attemptId, { expectedRevision: input.expectedRevision, strict: true }, (record, attempt) => {
			// `answer_saved` (first attempt), `evaluation_failed` (manual retry), or
			// `evaluating` (taking over a dead process's in-flight evaluation). The
			// caller decides via `learningRecoveryAction` that a new evaluation is due,
			// so a live same-process evaluation never reaches here.
			if (attempt.progress.stage !== "answer_saved"
				&& attempt.progress.stage !== "evaluation_failed"
				&& attempt.progress.stage !== "evaluating") {
				throw new LearningRecordError("RECORD_STATE_INVALID", "该作答当前不能开始评估", { sessionId });
			}
			attempt.evaluation_attempts += 1;
			attempt.progress = input.progress;
			return true;
		});
	}

	/**
	 * Persist a validated assessment (evaluating → evaluated).
	 *
	 * This transition is **lenient about the revision** (a pause during the model
	 * call bumps the checkpoint without invalidating the score), but it still
	 * checks the evaluation identity: the `evaluation_run_id` must match the one
	 * that began the run, so a late/stale completion can never overwrite a newer
	 * result. It never touches the checkpoint `status`, so a paused checkpoint
	 * stays paused.
	 */
	async completeEvaluation(
		sessionId: string,
		attemptId: string,
		input: {
			expectedRevision: number;
			evaluationRunId: string;
			progress: Extract<LearningAttemptProgress, { stage: "evaluated" }>;
		},
	): Promise<LearningSessionRecord> {
		return this.mutateAttempt(sessionId, attemptId, { expectedRevision: input.expectedRevision, strict: false }, (record, attempt) => {
			if (attempt.progress.stage !== "evaluating") {
				throw new LearningRecordError("RECORD_STATE_INVALID", "该作答没有正在进行的评估", { sessionId });
			}
			if (attempt.progress.evaluation_run_id !== input.evaluationRunId) {
				throw new LearningRecordError("RECORD_STATE_INVALID", "评分运行已被更新，本次结果已过期", { sessionId });
			}
			attempt.progress = input.progress;
			return true;
		});
	}

	/** Persist an evaluation failure (evaluating → evaluation_failed). */
	async failEvaluation(
		sessionId: string,
		attemptId: string,
		input: {
			expectedRevision: number;
			evaluationRunId: string;
			progress: Extract<LearningAttemptProgress, { stage: "evaluation_failed" }>;
		},
	): Promise<LearningSessionRecord> {
		return this.mutateAttempt(sessionId, attemptId, { expectedRevision: input.expectedRevision, strict: false }, (record, attempt) => {
			if (attempt.progress.stage !== "evaluating") {
				throw new LearningRecordError("RECORD_STATE_INVALID", "该作答没有正在进行的评估", { sessionId });
			}
			if (attempt.progress.evaluation_run_id !== input.evaluationRunId) {
				throw new LearningRecordError("RECORD_STATE_INVALID", "评分运行已被更新，本次结果已过期", { sessionId });
			}
			attempt.progress = input.progress;
			return true;
		});
	}

	/**
	 * Compensating write: roll back an evaluation that could not start a valid
	 * model request (e.g. model returned not_ready between pre-check and call).
	 *
	 * Reasons and guarantees:
	 * 1. Validates that the attempt is currently in `evaluating` and matches `evaluationRunId`,
	 *    ensuring late/stale rollbacks never overwrite newer evaluations.
	 * 2. Decrements `evaluation_attempts` (if > 0) so the uninitiated call does not
	 *    consume the learner's retry budget.
	 * 3. Restores progress to `answer_saved` or the caller's previous progress so the
	 *    attempt is not permanently stuck in `evaluating`.
	 * 4. Tolerates revision drift (strict: false) because non-conflicting checkpoint
	 *    updates (such as pausing) during the call must not block compensation.
	 */
	async rollbackEvaluation(
		sessionId: string,
		attemptId: string,
		input: {
			expectedRevision: number;
			evaluationRunId: string;
			progress?: LearningAttemptProgress;
		},
	): Promise<LearningSessionRecord> {
		return this.mutateAttempt(sessionId, attemptId, { expectedRevision: input.expectedRevision, strict: false }, (record, attempt) => {
			if (attempt.progress.stage !== "evaluating") {
				throw new LearningRecordError("RECORD_STATE_INVALID", "该作答没有正在进行的评估", { sessionId });
			}
			if (attempt.progress.evaluation_run_id !== input.evaluationRunId) {
				throw new LearningRecordError("RECORD_STATE_INVALID", "评分运行已被更新，本次结果已过期", { sessionId });
			}
			if (attempt.evaluation_attempts > 0) {
				attempt.evaluation_attempts -= 1;
			}
			attempt.progress = input.progress ?? { stage: "answer_saved" };
			return true;
		});
	}

	/**
	 * Persist the recorded L1 learning evidence event (evaluated → evidence_recorded).
	 */
	async recordEvidence(
		sessionId: string,
		attemptId: string,
		input: {
			expectedRevision: number;
			event: LearningEvent;
			strict?: boolean;
		},
	): Promise<LearningSessionRecord> {
		return this.mutateAttempt(sessionId, attemptId, { expectedRevision: input.expectedRevision, strict: input.strict ?? true }, (record, attempt) => {
			if (attempt.progress.stage === "evidence_recorded") {
				return false;
			}
			if (attempt.progress.stage !== "evaluated") {
				throw new LearningRecordError("RECORD_STATE_INVALID", "该作答尚未评分，不能记录学习证据", { sessionId });
			}
			attempt.progress = {
				stage: "evidence_recorded",
				assessment: attempt.progress.assessment,
				event: input.event,
			};
			return true;
		});
	}

	/**
	 * Persist the confirmed profile projection (evidence_recorded → profile_projected).
	 */
	async recordProfileProjected(
		sessionId: string,
		attemptId: string,
		input: {
			expectedRevision: number;
			profileVersion: number;
			strict?: boolean;
		},
	): Promise<LearningSessionRecord> {
		return this.mutateAttempt(sessionId, attemptId, { expectedRevision: input.expectedRevision, strict: input.strict ?? true }, (record, attempt) => {
			if (attempt.progress.stage === "profile_projected") {
				return false;
			}
			if (attempt.progress.stage !== "evidence_recorded") {
				throw new LearningRecordError("RECORD_STATE_INVALID", "该作答尚未记录证据，不能标记画像投影", { sessionId });
			}
			attempt.progress = {
				stage: "profile_projected",
				assessment: attempt.progress.assessment,
				event: attempt.progress.event,
				profile_version: input.profileVersion,
			};
			return true;
		});
	}

	/**
	 * Complete an attempt and advance the checkpoint (profile_projected → completed).
	 *
	 * Uses `advanceCheckpointForAttempt` to advance the checkpoint step to "feedback"
	 * and clear pending_attempt_id.
	 */
	async completeAttempt(
		sessionId: string,
		attemptId: string,
		input: {
			expectedRevision: number;
			strict?: boolean;
		},
	): Promise<LearningSessionRecord> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			const existing = await this.get(sessionId);
			if (!existing) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "学习记录不存在", { sessionId });
			}
			if ((input.strict ?? true) && existing.checkpoint.revision !== input.expectedRevision) {
				throw new LearningRecordError("RECORD_CONFLICT", "学习检查点已被更新，请重新加载", {
					sessionId, currentRevision: existing.checkpoint.revision,
				});
			}
			const attempt = existing.attempts.find((candidate) => candidate.attempt_id === attemptId);
			if (!attempt) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "作答不存在", { sessionId });
			}
			if (attempt.progress.stage === "completed") {
				return existing;
			}
			if (attempt.progress.stage !== "profile_projected") {
				throw new LearningRecordError("RECORD_STATE_INVALID", "该作答尚未完成画像投影，不能完成", { sessionId });
			}
			if (existing.checkpoint.pending_attempt_id !== attemptId) {
				throw new LearningRecordError("RECORD_STATE_INVALID", "该作答不是当前待处理的作答", { sessionId });
			}

			const advanced = advanceCheckpointForAttempt(existing.checkpoint, attempt, this.now());
			// The attempt may only be marked `completed` when the checkpoint really
			// advanced. A refusal means the checkpoint is not in the state this
			// completion assumes (already completed, not awaiting an answer, or a
			// different question) — reporting success there would claim progress the
			// learner never made. An idempotent replay is handled above (an attempt
			// already at `completed` returns early), so reaching here with
			// `advanced === false` is always an inconsistent state.
			if (!advanced.advanced) {
				throw new LearningRecordError(
					"RECORD_STATE_INVALID",
					"学习检查点未推进（状态或题目不匹配），不能标记作答完成",
					{ sessionId, currentRevision: existing.checkpoint.revision },
				);
			}
			existing.checkpoint = advanced.checkpoint;
			attempt.progress = {
				stage: "completed",
				assessment: attempt.progress.assessment,
				event: attempt.progress.event,
				profile_version: attempt.progress.profile_version,
				checkpoint_advanced: true,
			};

			await writeJsonDurable(filePath, existing).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			await this.refreshProjection(sessionId, existing).catch((err: unknown) => {
				logger.warn({ err, sessionId }, "learning projection refresh failed (recoverable)");
			});
			return existing;
		});
	}

	/**
	 * Serialized read-modify-write of one attempt's progress. Shared by the
	 * begin/complete/fail evaluation transitions so they all enforce the same
	 * existence + state discipline.
	 *
	 * `strict` controls the revision check: the "begin" transition must match the
	 * caller's revision exactly (so concurrent retries cannot both start), while
	 * the "complete"/"fail" transitions tolerate a moved revision because a pause
	 * during the model call must not strand the attempt in `evaluating`.
	 */
	private async mutateAttempt(
		sessionId: string,
		attemptId: string,
		options: { expectedRevision: number; strict: boolean },
		mutate: (record: LearningSessionRecord, attempt: LearningAttempt) => boolean | void,
	): Promise<LearningSessionRecord> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			const existing = await this.get(sessionId);
			if (!existing) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "学习记录不存在", { sessionId });
			}
			if (options.strict && existing.checkpoint.revision !== options.expectedRevision) {
				throw new LearningRecordError("RECORD_CONFLICT", "学习检查点已被更新，请重新加载", {
					sessionId, currentRevision: existing.checkpoint.revision,
				});
			}
			const attempt = existing.attempts.find((candidate) => candidate.attempt_id === attemptId);
			if (!attempt) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "作答不存在", { sessionId });
			}
			if (existing.checkpoint.pending_attempt_id !== attemptId) {
				throw new LearningRecordError("RECORD_STATE_INVALID", "该作答不是当前待处理的作答", { sessionId });
			}
			const changed = mutate(existing, attempt);
			if (changed === false) return existing;

			existing.checkpoint.revision += 1;
			existing.checkpoint.updated_at = this.now().toISOString();
			await writeJsonDurable(filePath, existing).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			await this.refreshProjection(sessionId, existing).catch((err: unknown) => {
				logger.warn({ err, sessionId }, "learning projection refresh failed (recoverable)");
			});
			return existing;
		});
	}

	/**
	 * Pause the checkpoint.
	 *
	 * - A missing record is a 404-class error, never an implicit create.
	 * - Pausing an already-paused record is idempotent: no revision bump, no write.
	 * - A completed checkpoint cannot be paused.
	 * - A stale `expectedRevision` still fails with RECORD_CONFLICT.
	 */
	async pause(sessionId: string, expectedRevision: number): Promise<LearningSessionRecord> {
		return this.transition(sessionId, expectedRevision, "paused");
	}

	/**
	 * Resume a paused checkpoint. Same contract as `pause`: missing → not found,
	 * idempotent when already active, and a completed checkpoint can never be
	 * resumed.
	 */
	async resume(sessionId: string, expectedRevision: number): Promise<LearningSessionRecord> {
		return this.transition(sessionId, expectedRevision, "active");
	}

	/** Shared pause/resume transition with an explicit state machine. */
	private async transition(
		sessionId: string,
		expectedRevision: number,
		target: "paused" | "active",
	): Promise<LearningSessionRecord> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			const existing = await this.get(sessionId);
			if (!existing) {
				throw new LearningRecordError("RECORD_NOT_FOUND", "学习记录不存在", { sessionId });
			}
			if (existing.checkpoint.revision !== expectedRevision) {
				throw new LearningRecordError("RECORD_CONFLICT", "学习检查点已被更新，请重新加载", {
					sessionId, currentRevision: existing.checkpoint.revision,
				});
			}
			// A completed checkpoint is terminal: neither pause nor resume applies.
			if (existing.checkpoint.status === "completed") {
				throw new LearningRecordError("RECORD_STATE_INVALID", "学习检查点已完成，不能变更状态", { sessionId });
			}
			// Idempotent: already in the target state → return without bumping.
			if (existing.checkpoint.status === target) return existing;
			existing.checkpoint.status = target;
			existing.checkpoint.revision += 1;
			existing.checkpoint.updated_at = this.now().toISOString();
			await writeJsonDurable(filePath, existing).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			await this.refreshProjection(sessionId, existing).catch((err: unknown) => {
				logger.warn({ err, sessionId }, "learning projection refresh failed (recoverable)");
			});
			return existing;
		});
	}

	/** Rebuild the meta projection from the authoritative record (idempotent). */
	async refreshProjection(sessionId: string, record?: LearningSessionRecord): Promise<void> {
		const authoritative = record ?? (await this.get(sessionId));
		if (!authoritative) {
			await this.metaStore.setLearningProjection(sessionId, null);
			return;
		}
		await this.metaStore.setLearningProjection(sessionId, projectionOf(authoritative));
	}

	/** Remove the authoritative record and its projection (session deletion). */
	async remove(sessionId: string): Promise<boolean> {
		assertSessionId(sessionId);
		this.assertOpen();
		const filePath = this.filePath(sessionId);
		return runExclusive(filePath, async () => {
			await this.ensureWriteLock();
			const existing = await this.get(sessionId);
			if (!existing) return false;
			await removeFile(filePath).catch((err: unknown) => {
				throw mapFileStoreError(err);
			});
			await this.metaStore.setLearningProjection(sessionId, null).catch((err: unknown) => {
				logger.warn({ err, sessionId }, "learning projection removal failed (recoverable)");
			});
			return true;
		});
	}

	/**
	 * Run `fn` inside this record's per-file queue and while the writer lock is
	 * held, handing it the authoritative record as of that moment.
	 *
	 * Callers use this when a decision takes from the record must still be true
	 * when they act on it (e.g. "branch this conversation away from its later
	 * turns"): every B2 writer — `create`, `commitQuestion`, `commitAttempt`,
	 * finalize — serializes on the same file queue *and* writer lock, so no
	 * evidence, attempt or pending question can land between the read and the
	 * callback's action.
	 *
	 * Lock order is Agent queue → B2 writer lock. Holding the B2 lock while
	 * waiting for the Agent queue would invert that order and can deadlock, so
	 * callers must already be inside the Agent queue when they call this.
	 */
	async withRecordLock<T>(
		sessionId: string,
		fn: (record: LearningSessionRecord | undefined) => Promise<T> | T,
	): Promise<T> {
		assertSessionId(sessionId);
		this.assertOpen();
		return runExclusive(this.filePath(sessionId), async () => {
			await this.ensureWriteLock();
			const record = await this.get(sessionId);
			return fn(record);
		});
	}

	/**
	 * Stop accepting new writes, drain the already-accepted queues, then release
	 * the store-owned writer lock. `closed` flips first so any write starting
	 * after this line is rejected by `assertOpen` before it can enqueue; writes
	 * accepted before the flip finish before the lock is released.
	 */
	async close(): Promise<void> {
		this.closed = true;
		const tails = [...fileQueues.entries()].filter(([path]) => path.startsWith(this.dir));
		await Promise.all(tails.map(([, tail]) => tail));
		const lock = this.ownLock;
		this.ownLock = undefined;
		await lock?.release();
	}

	private assertOpen(): void {
		if (this.closed) throw new LearningRecordError("RECORD_CLOSED", "学习记录存储已关闭");
	}

	private async ensureWriteLock(): Promise<void> {
		// `closed` is checked by assertOpen() before a write enqueues.
		if (this.injectedLock) {
			await this.injectedLock.assertOwned().catch((err: unknown) => {
				throw mapLockError(err);
			});
			return;
		}
		if (!this.ownLock) {
			this.ownLock = await acquireWriterLock(this.dataDir).catch((err: unknown) => {
				throw mapLockError(err);
			});
		}
		await this.ownLock.assertOwned().catch((err: unknown) => {
			throw mapLockError(err);
		});
	}
}

/** Re-exported question ref helper for callers that only need identity. */
export type { LearningQuestionRef, LearningCheckpoint, LearningQuestion };
