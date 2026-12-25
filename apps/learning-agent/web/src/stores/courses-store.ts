import { EventEmitter } from "./event-emitter.js";
import { sessionsStore } from "./sessions-store.js";
import { ApiError } from "../api/client.js";
import {
	applyPlanSuggestion as apiApplyPlanSuggestion,
	archiveCourse as apiArchiveCourse,
	archivePlan as apiArchivePlan,
	restoreCourse as apiRestoreCourse,
	resumeCourse as apiResumeCourse,
	bindCourseGoal as apiBindCourseGoal,
	bindCourseSource as apiBindCourseSource,
	confirmPlan as apiConfirmPlan,
	conflictRevision,
	courseErrorCode,
	createCourse as apiCreateCourse,
	createPlan as apiCreatePlan,
	deleteCourse as apiDeleteCourse,
	deletePlan as apiDeletePlan,
	generatePlan as apiGeneratePlan,
	getCourse as apiGetCourse,
	getCourseDeletionPreview,
	getCourseLearner,
	getCourseSessions,
	getCourseSettings,
	getCourseSource,
	getDailyPlans,
	getPlanDeletionPreview,
	getPlanDetail,
	getPlanSuggestions,
	getSessionCourseContext,
	getUnclassified,
	listCourseSources,
	listCourses,
	listPlans,
	listTasks,
	putCourseSettings,
	replacePlanDraft as apiReplacePlanDraft,
	reorderPlanTasks as apiReorderPlanTasks,
	retryCourseSource,
	startCourseLearning,
	unbindCourseGoal as apiUnbindCourseGoal,
	unbindCourseSource,
	updateCourse as apiUpdateCourse,
	updateTask as apiUpdateTask,
	uploadCourseSource,
	listCourseSourceCandidates,
	type CourseDailyPlan,
	type CourseDeletionReport,
	type CourseDetail,
	type CourseGoalBinding,
	type CourseLearnerView,
	type CourseSettings,
	type CourseSourceCandidate,
	type CourseSourceView,
	type CourseStatus,
	type CourseSummary,
	type DailyPlanSnapshot,
	type PlanDeletionReport,
	type LearningStartResult,
	type LearningTask,
	type PlanDetail,
	type PlanListItem,
	type PlanStructure,
	type PlanSuggestion,
	type PlanSuggestionsResult,
	type SessionCourseContext,
	type StageDraft,
	type StudyPlan,
	type TaskDraft,
	type TaskStatus,
	type UnclassifiedRecords,
} from "../api/courses.js";

interface CoursesStoreEvents {
	change: void;
}

/** Tone of the last write, so pages can style success / error / conflict apart. */
export type CourseFeedbackTone = "success" | "error" | "conflict";

export interface CourseFeedback {
	tone: CourseFeedbackTone;
	/**
	 * Localized text for a caller that has no i18n access (rare). The store
	 * cannot translate: it has no language and must not cache a translated
	 * string, or a language switch would leave stale text on screen.
	 */
	message: string;
	/**
	 * E4.9e: the same message as a translation key plus its parameters. The
	 * render layer resolves it with the current language, so switching language
	 * re-renders the existing feedback instead of keeping the old text.
	 */
	messageKey?: string;
	messageParams?: Record<string, string | number>;
	/** Stable server error code, when the response carried one. */
	code?: string;
	/** Server revision for a 409, so the UI can name the version it re-read. */
	revision?: number;
}

/** E4.9e-R1: a success message as a translation key plus its parameters. */
export interface SuccessFeedback {
	key: string;
	params?: Record<string, string | number>;
}

/** Shorthand for the many `runWrite` calls that need no parameters. */
const ok = (key: string): SuccessFeedback => ({ key });

/** One course-scoped session context plus the stage label resolved for it. */
export interface SessionContextEntry {
	context: SessionCourseContext;
	stageTitle?: string;
	/** Non-blocking notices from `learning/start` (e.g. legacy duplicate sessions). */
	warnings: string[];
}

const STAGE_LABEL_CACHE_LIMIT = 40;

/**
 * E4.9e — turn a failed write into a translation key, not a sentence.
 *
 * Order of preference:
 *
 * 1. a known server error code (`course_archived`, `course_paused`, …) maps to
 *    its own key, so the message follows the UI language;
 * 2. an HTTP status maps to a stable client-side category (404 / 409 / 503);
 * 3. anything else falls back to the generic failure key.
 *
 * The raw server `message` is kept on `CourseFeedback.message` for diagnostics
 * only: it is written by the backend in one language and must never be the
 * primary text a learner reads.
 */
function feedbackFor(err: unknown): { messageKey: string; messageParams?: Record<string, string | number>; message: string } {
	const raw = err instanceof ApiError
		? (typeof err.data?.message === "string" ? err.data.message : err.message)
		: err instanceof Error ? err.message : "";
	const code = courseErrorCode(err);
	if (code) {
		const known = COURSE_ERROR_KEYS[code];
		if (known) return { messageKey: known, message: raw };
	}
	if (err instanceof ApiError) {
		if (err.status === 404) return { messageKey: "course.error.notFound", message: raw };
		if (err.status === 409) return { messageKey: "course.error.conflict", message: raw };
		if (err.status === 503) return { messageKey: "course.error.unavailable", message: raw };
	}
	return { messageKey: "course.error.generic", message: raw };
}

/**
 * E4.9e — a failure the store can describe without knowing the language.
 *
 * `message` is the raw server sentence (diagnostics only); the render layer
 * resolves `messageKey` with the learner's current language, so a language
 * switch updates an error already on screen.
 */
export interface CourseErrorRef {
	messageKey: string;
	messageParams?: Record<string, string | number>;
	message: string;
	code?: string;
}

function errorRef(err: unknown): CourseErrorRef {
	const detail = feedbackFor(err);
	const code = courseErrorCode(err);
	return { ...detail, ...(code ? { code } : {}) };
}

/**
 * Server codes the course UI can explain. Every other code falls back to the
 * HTTP-status category, so a new backend code still renders a sensible
 * localized message instead of a raw sentence.
 */
const COURSE_ERROR_KEYS: Record<string, string> = {
	course_archived: "course.error.archived",
	course_paused: "course.error.paused",
	course_completed: "course.error.completed",
	course_required: "course.error.courseRequired",
	course_not_found: "course.error.notFound",
	plan_not_found: "course.error.notFound",
	task_not_found: "course.error.notFound",
	course_conflict: "course.error.conflict",
	learning_state_invalid: "course.error.stateInvalid",
	learning_not_found: "course.error.stateInvalid",
	learning_conflict: "course.error.conflict",
	learning_corrupt: "course.error.dataCorrupt",
	learning_read_only: "course.error.readOnly",
	learning_unavailable: "course.error.unavailable",
	course_io: "course.error.unavailable",
	course_corrupt: "course.error.dataCorrupt",
	course_unreadable: "course.error.dataCorrupt",
	course_writer_lock: "course.error.locked",
	course_lock_lost: "course.error.locked",
	session_busy: "course.error.sessionBusy",
	storage_unavailable: "course.error.storageUnavailable",
	workspace_unavailable: "course.error.workspaceUnavailable",
	app_initialization_failed: "course.error.appInitFailed",
};

function newRequestId(): string {
	const cryptoObject = globalThis.crypto as Crypto | undefined;
	if (cryptoObject?.randomUUID) return `learn_${cryptoObject.randomUUID().replace(/-/g, "")}`;
	return `learn_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

/**
 * Course domain state (E4.5a).
 *
 * The server is the only authority for courses, plans, tasks, material status
 * and learning-start results. This store caches what was last read so several
 * pages can render the same facts without each fetching their own copy, and it
 * never derives a course fact (progress, mastery, "which task is current")
 * that the server already computed.
 *
 * Isolation rules:
 *
 * - every course-scoped read carries a ticket and the course id it was issued
 *   for; switching course aborts the in-flight request and a late response for
 *   the previous course is dropped instead of overwriting the new one;
 * - reads and writes have separate tickets, so a slow reload cannot erase a
 *   write that committed after it started;
 * - a failed write is reported through `feedback` and, for a 409, the affected
 *   domain is re-read so the page shows the server's current revision.
 */
class CoursesStoreImpl extends EventEmitter<CoursesStoreEvents> {
	// --- course list ---
	courses: CourseSummary[] = [];
	coursesLoading = false;
	coursesError: CourseErrorRef | null = null;
	private _coursesTicket = 0;

	// --- cross-course daily snapshot ---
	daily: DailyPlanSnapshot | null = null;
	dailyLoading = false;
	dailyError: CourseErrorRef | null = null;
	private _dailyTicket = 0;
	private _dailyController: AbortController | null = null;

	// --- one course's daily snapshot (works for paused/archived too) ---
	courseDaily: DailyPlanSnapshot | null = null;
	courseDailyLoading = false;
	courseDailyError: CourseErrorRef | null = null;
	private _courseDailyTicket = 0;

	// --- selected course ---
	selectedCourseId: string | null = null;

	detail: CourseDetail | null = null;
	detailLoading = false;
	detailError: CourseErrorRef | null = null;
	private _detailTicket = 0;

	plans: PlanListItem[] = [];
	plansLoading = false;
	plansError: CourseErrorRef | null = null;
	private _plansTicket = 0;

	planDetail: PlanDetail | null = null;
	planDetailLoading = false;
	planDetailError: CourseErrorRef | null = null;
	private _planDetailTicket = 0;

	suggestions: PlanSuggestionsResult | null = null;
	suggestionsLoading = false;
	suggestionsError: CourseErrorRef | null = null;
	private _suggestionsTicket = 0;

	sources: CourseSourceView[] = [];
	sourcesLoading = false;
	sourcesError: CourseErrorRef | null = null;
	private _sourcesTicket = 0;

	unclassified: UnclassifiedRecords | null = null;
	unclassifiedLoading = false;
	unclassifiedError: CourseErrorRef | null = null;
	private _unclassifiedTicket = 0;

	courseSessions: Awaited<ReturnType<typeof getCourseSessions>> | null = null;
	courseSessionsLoading = false;
	courseSessionsError: CourseErrorRef | null = null;
	private _courseSessionsTicket = 0;

	courseLearner: CourseLearnerView | null = null;
	courseLearnerLoading = false;
	courseLearnerError: CourseErrorRef | null = null;
	private _courseLearnerTicket = 0;

	courseSettings: CourseSettings | null = null;
	private _courseSettingsTicket = 0;

	// --- delete preflight (E4.7) ---
	/**
	 * Counts and refusal reasons for the course or plan the dialog is about to
	 * delete. Held in the store (not the dialog) so a second dialog mount reads
	 * the same server answer and a course switch can retire it.
	 */
	deletionPreview: CourseDeletionReport | PlanDeletionReport | null = null;
	deletionPreviewLoading = false;
	deletionPreviewError: CourseErrorRef | null = null;
	private _deletionPreviewTicket = 0;
	private _deletionPreviewController: AbortController | null = null;

	sourceCandidates: CourseSourceCandidate[] = [];
	sourceCandidatesLoading = false;
	sourceCandidatesError: CourseErrorRef | null = null;
	private _sourceCandidatesTicket = 0;

	// --- writes ---
	pendingAction: string | null = null;
	feedback: CourseFeedback | null = null;
	/**
	 * Bumped whenever the selected course changes. A write captures the epoch it
	 * started in; once the learner moves to another course its result and its
	 * failure belong to a page that is no longer on screen, so neither may be
	 * reported under the new course (E4.6a).
	 */
	private _writeEpoch = 0;
	private _writeSeq = 0;
	private _pendingWrite: { id: number; epoch: number } | null = null;

	// --- session context (course/task shown on the AI learning page) ---
	sessionContexts: Record<string, SessionContextEntry> = {};
	private _sessionContextTicket = 0;
	private _sessionContextController: AbortController | null = null;
	private _stageLabels = new Map<string, Record<string, string>>();

	private _courseController: AbortController | null = null;

	private notify(): void {
		this.emit("change", undefined);
	}

	/** The course id a course-scoped response must still match to be paintable. */
	private courseScoped(courseId: string): boolean {
		return this.selectedCourseId === courseId;
	}

	clearFeedback(): void {
		if (this.feedback === null) return;
		this.feedback = null;
		this.notify();
	}

	// ------------------------------------------------------------------
	// Reads
	// ------------------------------------------------------------------

	async loadCourses(): Promise<void> {
		const ticket = ++this._coursesTicket;
		this.coursesLoading = true;
		this.coursesError = null;
		this.notify();
		try {
			const courses = await listCourses();
			if (ticket !== this._coursesTicket) return;
			this.courses = courses;
		} catch (err) {
			if (ticket !== this._coursesTicket) return;
			this.courses = [];
			this.coursesError = errorRef(err);
		} finally {
			if (ticket === this._coursesTicket) {
				this.coursesLoading = false;
				this.notify();
			}
		}
	}

	async loadDaily(): Promise<void> {
		const ticket = ++this._dailyTicket;
		this._dailyController?.abort();
		const controller = new AbortController();
		this._dailyController = controller;
		this.dailyLoading = true;
		this.dailyError = null;
		this.notify();
		try {
			const snapshot = await getDailyPlans({ signal: controller.signal });
			if (ticket !== this._dailyTicket) return;
			this.daily = snapshot;
		} catch (err) {
			if (controller.signal.aborted || ticket !== this._dailyTicket) return;
			this.daily = null;
			this.dailyError = errorRef(err);
		} finally {
			if (ticket === this._dailyTicket) {
				this.dailyLoading = false;
				this.notify();
			}
		}
	}

	async loadCourseDaily(courseId: string): Promise<void> {
		const ticket = ++this._courseDailyTicket;
		this.courseDailyLoading = true;
		this.courseDailyError = null;
		this.notify();
		try {
			const snapshot = await getDailyPlans({ courseId });
			if (ticket !== this._courseDailyTicket || !this.courseScoped(courseId)) return;
			this.courseDaily = snapshot;
		} catch (err) {
			if (ticket !== this._courseDailyTicket || !this.courseScoped(courseId)) return;
			this.courseDaily = null;
			this.courseDailyError = errorRef(err);
		} finally {
			if (ticket === this._courseDailyTicket) {
				this.courseDailyLoading = false;
				this.notify();
			}
		}
	}

	/**
	 * Select the course a detail view works on.
	 *
	 * Everything course-scoped is dropped first: showing course A's plans under
	 * course B for one frame is exactly the "old response overwrites the new
	 * course" bug this method exists to prevent.
	 */
	selectCourse(courseId: string | null): void {
		if (this.selectedCourseId === courseId) return;
		this.selectedCourseId = courseId;
		this._courseController?.abort();
		this._courseController = null;
		this._detailTicket += 1;
		this._plansTicket += 1;
		this._planDetailTicket += 1;
		this._suggestionsTicket += 1;
		this._sourcesTicket += 1;
		this._unclassifiedTicket += 1;
		this._courseSessionsTicket += 1;
		this._courseLearnerTicket += 1;
		this._courseDailyTicket += 1;
		this._courseSettingsTicket += 1;
		this._sourceCandidatesTicket += 1;
		this._deletionPreviewTicket += 1;
		this._deletionPreviewController?.abort();
		this._deletionPreviewController = null;
		// A write that started under the previous course can no longer report
		// anything: its success, its error and its pending state all belong to a
		// page the learner has left (E4.6a).
		this._writeEpoch += 1;
		this._pendingWrite = null;
		this.detail = null;
		this.detailLoading = false;
		this.detailError = null;
		this.plans = [];
		this.plansLoading = false;
		this.plansError = null;
		this.planDetail = null;
		this.planDetailLoading = false;
		this.planDetailError = null;
		this.suggestions = null;
		this.suggestionsLoading = false;
		this.suggestionsError = null;
		this.sources = [];
		this.sourcesLoading = false;
		this.sourcesError = null;
		this.unclassified = null;
		this.unclassifiedLoading = false;
		this.unclassifiedError = null;
		this.courseSessions = null;
		this.courseSessionsLoading = false;
		this.courseSessionsError = null;
		this.courseLearner = null;
		this.courseLearnerLoading = false;
		this.courseLearnerError = null;
		this.courseDaily = null;
		this.courseDailyLoading = false;
		this.courseDailyError = null;
		this.courseSettings = null;
		this.sourceCandidates = [];
		this.sourceCandidatesLoading = false;
		this.sourceCandidatesError = null;
		this.deletionPreview = null;
		this.deletionPreviewLoading = false;
		this.deletionPreviewError = null;
		this.pendingAction = null;
		// A write result belongs to the course that produced it; carrying it over
		// would show "计划已确认" under a course the learner just opened.
		this.feedback = null;
		this.notify();
	}

	/**
	 * Start a course-detail read, cancelling the previous one.
	 *
	 * A course switch must release the old request instead of letting it finish
	 * and paint over the course the user is now looking at.
	 */
	private beginCourseRead(): AbortSignal {
		this._courseController?.abort();
		const controller = new AbortController();
		this._courseController = controller;
		return controller.signal;
	}

	async loadDetail(courseId: string): Promise<void> {
		const ticket = ++this._detailTicket;
		const signal = this.beginCourseRead();
		this.detailLoading = true;
		this.detailError = null;
		this.notify();
		try {
			const detail = await apiGetCourse(courseId, signal);
			if (ticket !== this._detailTicket || !this.courseScoped(courseId)) return;
			this.detail = detail;
			// The snapshot already carries the stage labels; cache them so a
			// session context can name the phase without another round trip.
			this._stageLabels.set(courseId, Object.fromEntries(detail.stages.map((stage) => [stage.stage_id, stage.title])));
			this._trimStageLabels();
		} catch (err) {
			if (signal.aborted || ticket !== this._detailTicket || !this.courseScoped(courseId)) return;
			this.detail = null;
			this.detailError = errorRef(err);
		} finally {
			if (ticket === this._detailTicket) {
				this.detailLoading = false;
				this.notify();
			}
		}
	}

	async loadPlans(courseId: string): Promise<void> {
		const ticket = ++this._plansTicket;
		this.plansLoading = true;
		this.plansError = null;
		this.notify();
		try {
			const plans = await listPlans(courseId);
			if (ticket !== this._plansTicket || !this.courseScoped(courseId)) return;
			this.plans = plans;
		} catch (err) {
			if (ticket !== this._plansTicket || !this.courseScoped(courseId)) return;
			this.plans = [];
			this.plansError = errorRef(err);
		} finally {
			if (ticket === this._plansTicket) {
				this.plansLoading = false;
				this.notify();
			}
		}
	}

	async loadPlanDetail(courseId: string, planId: string): Promise<void> {
		const ticket = ++this._planDetailTicket;
		this.planDetailLoading = true;
		this.planDetailError = null;
		this.notify();
		try {
			const detail = await getPlanDetail(courseId, planId);
			if (ticket !== this._planDetailTicket || !this.courseScoped(courseId)) return;
			this.planDetail = detail;
		} catch (err) {
			if (ticket !== this._planDetailTicket || !this.courseScoped(courseId)) return;
			this.planDetail = null;
			this.planDetailError = errorRef(err);
		} finally {
			if (ticket === this._planDetailTicket) {
				this.planDetailLoading = false;
				this.notify();
			}
		}
	}

	async loadSuggestions(courseId: string, planId: string): Promise<void> {
		const ticket = ++this._suggestionsTicket;
		this.suggestionsLoading = true;
		this.suggestionsError = null;
		this.notify();
		try {
			const result = await getPlanSuggestions(courseId, planId);
			if (ticket !== this._suggestionsTicket || !this.courseScoped(courseId)) return;
			this.suggestions = result;
		} catch (err) {
			if (ticket !== this._suggestionsTicket || !this.courseScoped(courseId)) return;
			this.suggestions = null;
			this.suggestionsError = errorRef(err);
		} finally {
			if (ticket === this._suggestionsTicket) {
				this.suggestionsLoading = false;
				this.notify();
			}
		}
	}

	async loadSources(courseId: string): Promise<void> {
		const ticket = ++this._sourcesTicket;
		this.sourcesLoading = true;
		this.sourcesError = null;
		this.notify();
		try {
			const sources = await listCourseSources(courseId);
			if (ticket !== this._sourcesTicket || !this.courseScoped(courseId)) return;
			this.sources = sources;
		} catch (err) {
			if (ticket !== this._sourcesTicket || !this.courseScoped(courseId)) return;
			this.sources = [];
			this.sourcesError = errorRef(err);
		} finally {
			if (ticket === this._sourcesTicket) {
				this.sourcesLoading = false;
				this.notify();
			}
		}
	}

	async loadSourceDetail(courseId: string, sourceId: string) {
		return getCourseSource(courseId, sourceId);
	}

	async loadUnclassified(): Promise<void> {
		const ticket = ++this._unclassifiedTicket;
		this.unclassifiedLoading = true;
		this.unclassifiedError = null;
		this.notify();
		try {
			const records = await getUnclassified();
			if (ticket !== this._unclassifiedTicket) return;
			this.unclassified = records;
		} catch (err) {
			if (ticket !== this._unclassifiedTicket) return;
			this.unclassified = null;
			this.unclassifiedError = errorRef(err);
		} finally {
			if (ticket === this._unclassifiedTicket) {
				this.unclassifiedLoading = false;
				this.notify();
			}
		}
	}

	async loadCourseSessions(courseId: string): Promise<void> {
		const ticket = ++this._courseSessionsTicket;
		this.courseSessionsLoading = true;
		this.courseSessionsError = null;
		this.notify();
		try {
			const sessions = await getCourseSessions(courseId);
			if (ticket !== this._courseSessionsTicket || !this.courseScoped(courseId)) return;
			this.courseSessions = sessions;
		} catch (err) {
			if (ticket !== this._courseSessionsTicket || !this.courseScoped(courseId)) return;
			this.courseSessions = null;
			this.courseSessionsError = errorRef(err);
		} finally {
			if (ticket === this._courseSessionsTicket) {
				this.courseSessionsLoading = false;
				this.notify();
			}
		}
	}

	async loadCourseLearner(courseId: string): Promise<void> {
		const ticket = ++this._courseLearnerTicket;
		this.courseLearnerLoading = true;
		this.courseLearnerError = null;
		this.notify();
		try {
			const view = await getCourseLearner(courseId);
			if (ticket !== this._courseLearnerTicket || !this.courseScoped(courseId)) return;
			this.courseLearner = view;
		} catch (err) {
			if (ticket !== this._courseLearnerTicket || !this.courseScoped(courseId)) return;
			this.courseLearner = null;
			this.courseLearnerError = errorRef(err);
		} finally {
			if (ticket === this._courseLearnerTicket) {
				this.courseLearnerLoading = false;
				this.notify();
			}
		}
	}

	/**
	 * Read the delete preflight for the dialog.
	 *
	 * One target at a time: opening another dialog aborts the previous request
	 * so a late answer cannot describe a course the learner already left.
	 */
	async loadDeletionPreview(target: { kind: "course"; courseId: string } | {
		kind: "plan";
		courseId: string;
		planId: string;
	}): Promise<void> {
		const ticket = ++this._deletionPreviewTicket;
		this._deletionPreviewController?.abort();
		const controller = new AbortController();
		this._deletionPreviewController = controller;
		this.deletionPreviewLoading = true;
		this.deletionPreviewError = null;
		this.deletionPreview = null;
		this.notify();
		try {
			const preview = target.kind === "course"
				? await getCourseDeletionPreview(target.courseId, controller.signal)
				: await getPlanDeletionPreview(target.courseId, target.planId, controller.signal);
			if (ticket !== this._deletionPreviewTicket || controller.signal.aborted) return;
			this.deletionPreview = preview;
		} catch (err) {
			if (ticket !== this._deletionPreviewTicket || controller.signal.aborted) return;
			this.deletionPreview = null;
			this.deletionPreviewError = errorRef(err);
		} finally {
			if (ticket === this._deletionPreviewTicket) {
				this.deletionPreviewLoading = false;
				this.notify();
			}
		}
	}

	/** Drop the preflight when the dialog closes; no stale counts may linger. */
	clearDeletionPreview(): void {
		this._deletionPreviewTicket += 1;
		this._deletionPreviewController?.abort();
		this._deletionPreviewController = null;
		if (this.deletionPreview === null && this.deletionPreviewError === null && !this.deletionPreviewLoading) return;
		this.deletionPreview = null;
		this.deletionPreviewError = null;
		this.deletionPreviewLoading = false;
		this.notify();
	}

	async loadCourseSettings(courseId: string): Promise<void> {
		// Ticket-guarded like every other course-scoped read: two settings reads
		// can overlap (the plan and overview panels both mount), and without a
		// ticket the older answer can land last and restore a budget the learner
		// just changed (E4.6a).
		const ticket = ++this._courseSettingsTicket;
		try {
			const settings = await getCourseSettings(courseId);
			if (ticket !== this._courseSettingsTicket || !this.courseScoped(courseId)) return;
			this.courseSettings = settings;
			this.notify();
		} catch {
			// A missing budget is not an error: the server falls back to its own
			// default and the page shows "未设置".
			if (ticket !== this._courseSettingsTicket || !this.courseScoped(courseId)) return;
			this.courseSettings = null;
			this.notify();
		}
	}

	/**
	 * Every indexed L2 source in the shared store, with the course it currently
	 * belongs to (`null` = unclassified).
	 *
	 * 「关联已有资料」 used to offer only unclassified sources, so a document that
	 * already belonged to course A could not be attached to course B even though
	 * the server supports it (one source, many courses). This read is the
	 * candidate list; the binding itself stays a plain `POST .../sources`.
	 */
	async loadSourceCandidates(courseId: string): Promise<void> {
		const ticket = ++this._sourceCandidatesTicket;
		this.sourceCandidatesLoading = true;
		this.sourceCandidatesError = null;
		this.notify();
		try {
			const candidates = await listCourseSourceCandidates(courseId);
			if (ticket !== this._sourceCandidatesTicket || !this.courseScoped(courseId)) return;
			this.sourceCandidates = candidates;
		} catch (err) {
			if (ticket !== this._sourceCandidatesTicket || !this.courseScoped(courseId)) return;
			this.sourceCandidates = [];
			this.sourceCandidatesError = errorRef(err);
		} finally {
			if (ticket === this._sourceCandidatesTicket) {
				this.sourceCandidatesLoading = false;
				this.notify();
			}
		}
	}

	/**
	 * Read the course/task context of one conversation for the AI learning page.
	 *
	 * Ticket + controller: switching conversation must not let the previous
	 * session's course paint over the new one.
	 */
	async loadSessionContext(sessionId: string): Promise<void> {
		const ticket = ++this._sessionContextTicket;
		this._sessionContextController?.abort();
		const controller = new AbortController();
		this._sessionContextController = controller;
		try {
			const context = await getSessionCourseContext(sessionId, controller.signal);
			if (ticket !== this._sessionContextTicket) return;
			let stageTitle: string | undefined;
			if (!context.unclassified && context.course && context.task?.stage_id) {
				stageTitle = await this.resolveStageTitle(context.course.course_id, context.task.stage_id);
				if (ticket !== this._sessionContextTicket) return;
			}
			const previous = this.sessionContexts[sessionId];
			this.sessionContexts = {
				...this.sessionContexts,
				[sessionId]: { context, ...(stageTitle ? { stageTitle } : {}), warnings: previous?.warnings ?? [] },
			};
			this.notify();
		} catch {
			if (controller.signal.aborted || ticket !== this._sessionContextTicket) return;
			// Unclassified/unavailable context simply means "no course strip".
			const previous = this.sessionContexts[sessionId];
			if (previous) {
				this.sessionContexts = {
					...this.sessionContexts,
					[sessionId]: { ...previous, warnings: previous.warnings },
				};
			}
			this.notify();
		}
	}

	private async resolveStageTitle(courseId: string, stageId: string): Promise<string | undefined> {
		const cached = this._stageLabels.get(courseId);
		if (cached) return cached[stageId];
		try {
			const detail = await apiGetCourse(courseId);
			const labels = Object.fromEntries(detail.stages.map((stage) => [stage.stage_id, stage.title]));
			this._stageLabels.set(courseId, labels);
			this._trimStageLabels();
			return labels[stageId];
		} catch {
			return undefined;
		}
	}

	private _trimStageLabels(): void {
		while (this._stageLabels.size > STAGE_LABEL_CACHE_LIMIT) {
			const oldest = this._stageLabels.keys().next().value;
			if (oldest === undefined) return;
			this._stageLabels.delete(oldest);
		}
	}

	/** Attach the warnings returned by `learning/start` to its session entry. */
	recordStartWarnings(sessionId: string, warnings: string[]): void {
		if (warnings.length === 0) return;
		const entry = this.sessionContexts[sessionId];
		if (!entry) return;
		this.sessionContexts = {
			...this.sessionContexts,
			[sessionId]: { ...entry, warnings },
		};
		this.notify();
	}

	sessionContext(sessionId: string | null): SessionContextEntry | undefined {
		if (!sessionId) return undefined;
		return this.sessionContexts[sessionId];
	}

	// ------------------------------------------------------------------
	// Writes
	// ------------------------------------------------------------------

	/** True while the write identified by `id` may still paint its result. */
	private writeStillRelevant(id: number, epoch: number): boolean {
		return this._writeEpoch === epoch && this._pendingWrite?.id === id;
	}

	private async runWrite<T>(
		action: string,
		fn: () => Promise<T>,
		/**
		 * E4.9e-R1: the success text is a translation key, not a sentence.
		 * The store has no language, so a stored Chinese sentence would keep
		 * showing Chinese after the learner switches to English.
		 */
		success?: SuccessFeedback,
		onConflict?: () => Promise<void>,
	): Promise<T | null> {
		if (this.pendingAction) return null;
		const id = ++this._writeSeq;
		const epoch = this._writeEpoch;
		this._pendingWrite = { id, epoch };
		this.pendingAction = action;
		this.feedback = null;
		this.notify();
		try {
			const result = await fn();
			// A course switch during the request retires this write: the caller
			// still gets the server's answer, but no feedback is shown under the
			// course the learner is now looking at.
			if (!this.writeStillRelevant(id, epoch)) return result;
			this.feedback = success
				? {
					tone: "success",
					// `message` keeps the key for any caller that still reads it
					// directly; the UI resolves `messageKey` with the current language.
					message: success.key,
					messageKey: success.key,
					...(success.params ? { messageParams: success.params } : {}),
				}
				: null;
			return result;
		} catch (err) {
			if (!this.writeStillRelevant(id, epoch)) return null;
			const conflict = err instanceof ApiError && err.status === 409;
			const revision = conflictRevision(err);
			const code = courseErrorCode(err);
			const detail = feedbackFor(err);
			// A conflict is not just an error: the store already re-read the data,
			// so the message says which revision the learner is now looking at.
			this.feedback = {
				tone: conflict ? "conflict" : "error",
				message: detail.message,
				messageKey: conflict
					? (revision !== undefined ? "course.error.conflictWithRevision" : "course.error.conflictReread")
					: detail.messageKey,
				...(conflict && revision !== undefined ? { messageParams: { revision } } : {}),
				...(code ? { code } : {}),
				...(revision !== undefined ? { revision } : {}),
			};
			if (conflict && onConflict) await onConflict().catch(() => undefined);
			return null;
		} finally {
			// Only the write that still owns the slot clears it; a retired write
			// must not clear a newer one that replaced it after the switch.
			if (this._pendingWrite?.id === id) {
				this._pendingWrite = null;
				this.pendingAction = null;
				this.notify();
			}
		}
	}

	async createCourse(input: { title: string; description?: string }): Promise<CourseSummary | null> {
		const created = await this.runWrite("create_course", () => apiCreateCourse(input), ok("course.success.created"));
		if (!created) return null;
		await this.loadCourses();
		return this.courses.find((course) => course.course_id === created.course_id) ?? null;
	}

	async updateCourse(
		courseId: string,
		patch: { title?: string; description?: string; status?: CourseStatus },
	): Promise<boolean> {
		const updated = await this.runWrite("update_course", () => apiUpdateCourse(courseId, patch), ok("course.success.updated"));
		if (!updated) return false;
		// Keep every surface that cached the old title/description in step
		// without touching the course id or any related record: course list,
		// today/daily snapshot, detail, the open learner panel, session rows
		// (sessionsStore) and cached session->course strips.
		const nextContexts = { ...this.sessionContexts };
		let contextsChanged = false;
		for (const [sessionId, entry] of Object.entries(nextContexts)) {
			const context = entry.context;
			if (context.unclassified || !context.course || context.course.course_id !== courseId) continue;
			nextContexts[sessionId] = {
				...entry,
				context: {
					...context,
					course: { ...context.course, ...updated },
				},
			};
			contextsChanged = true;
		}
		if (contextsChanged) this.sessionContexts = nextContexts;
		await Promise.all([
			this.loadCourses(),
			this.courseScoped(courseId) ? this.loadDetail(courseId) : Promise.resolve(),
			this.courseScoped(courseId) ? this.loadCourseLearner(courseId) : Promise.resolve(),
			this.loadDaily(),
			sessionsStore.refresh().catch(() => undefined),
		]);
		if (contextsChanged) this.notify();
		return true;
	}

	async archiveCourse(courseId: string): Promise<boolean> {
		const archived = await this.runWrite("archive_course", () => apiArchiveCourse(courseId), ok("course.success.archived"));
		if (!archived) return false;
		await Promise.all([
			this.loadCourses(),
			this.loadDaily(),
			this.loadDetailIfCurrent(courseId),
			this.courseScoped(courseId) ? this.loadCourseDaily(courseId) : Promise.resolve(),
		]);
		return true;
	}

	/**
	 * Restore an archived course (E4.7-R1). The server answers with `paused`, so
	 * nothing re-enters today's plan until the learner resumes it explicitly.
	 */
	async restoreCourse(courseId: string): Promise<boolean> {
		const restored = await this.runWrite(
			"restore_course",
			() => apiRestoreCourse(courseId),
			ok("course.success.restored"),
		);
		if (!restored) return false;
		await Promise.all([
			this.loadCourses(),
			this.loadDaily(),
			this.loadDetailIfCurrent(courseId),
			this.courseScoped(courseId) ? this.loadCourseDaily(courseId) : Promise.resolve(),
			// E4.8e: restoring a course changes every child conversation's derived
			// `course.archived` / `daily_visible` on the server. Without this the
			// archive centre would keep the old split until a full reload.
			sessionsStore.refresh().catch(() => undefined),
		]);
		return true;
	}

	/**
	 * Resume a restored course (E4.7-R1). A resumed course re-enters the daily
	 * plan on the server's next calculation; nothing is started here.
	 */
	async resumeCourse(courseId: string): Promise<boolean> {
		const resumed = await this.runWrite("resume_course", () => apiResumeCourse(courseId), ok("course.success.resumed"));
		if (!resumed) return false;
		await Promise.all([
			this.loadCourses(),
			this.loadDaily(),
			this.loadDetailIfCurrent(courseId),
			this.courseScoped(courseId) ? this.loadCourseDaily(courseId) : Promise.resolve(),
		]);
		return true;
	}

	/**
	 * Permanently delete a course (E4.7).
	 *
	 * The server refuses when real learning history exists; the 409 blockers are
	 * reported through `feedback` untouched, and nothing is removed locally in
	 * that case. On success the course-scoped state is dropped rather than
	 * refreshed: every read for a deleted course would 404.
	 */
	async deleteCourse(courseId: string): Promise<boolean> {
		const outcome = await this.runWrite("delete_course", () => apiDeleteCourse(courseId), ok("course.success.deleted"));
		if (!outcome) return false;
		if (this.selectedCourseId === courseId) {
			// Dropping the selection also clears the notice; the delete is still
			// the last thing that happened, so its confirmation is restored.
			this.selectCourse(null);
			this.feedback = { tone: "success", message: "course.success.deleted", messageKey: "course.success.deleted" };
			this.notify();
		}
		this.clearDeletionPreview();
		// E4.8d: the delete also removed the course's conversations. Refresh the
		// session list so their rows disappear instead of lingering until reload.
		await Promise.all([this.loadCourses(), this.loadDaily(), sessionsStore.refresh().catch(() => undefined)]);
		return true;
	}

	async archivePlan(courseId: string, planId: string): Promise<boolean> {
		const archived = await this.runWrite(
			"archive_plan",
			() => apiArchivePlan(courseId, planId),
			ok("course.success.planArchived"),
		);
		if (!archived) return false;
		this.clearDeletionPreview();
		await Promise.all([
			this.loadPlans(courseId),
			this.loadPlanDetail(courseId, planId),
			this.loadDetailIfCurrent(courseId),
			this.loadDaily(),
			this.courseScoped(courseId) ? this.loadCourseDaily(courseId) : Promise.resolve(),
		]);
		return true;
	}

	/**
	 * Permanently delete a plan (E4.7). Only an unstarted plan is accepted; the
	 * server's 409 names the reasons otherwise.
	 */
	async deletePlan(courseId: string, planId: string): Promise<boolean> {
		const outcome = await this.runWrite("delete_plan", () => apiDeletePlan(courseId, planId), ok("course.success.planDeleted"));
		if (!outcome) return false;
		// The deleted plan's detail must not be re-read: it would 404.
		if (this.planDetail?.plan.plan_id === planId) {
			this._planDetailTicket += 1;
			this.planDetail = null;
			this.planDetailError = null;
			this.planDetailLoading = false;
		}
		if (this.suggestions?.plan_id === planId) this.suggestions = null;
		this.clearDeletionPreview();
		await Promise.all([
			this.loadPlans(courseId),
			this.loadDetailIfCurrent(courseId),
			this.loadDaily(),
			this.courseScoped(courseId) ? this.loadCourseDaily(courseId) : Promise.resolve(),
		]);
		this.notify();
		return true;
	}

	async bindGoal(courseId: string, goalId: string): Promise<boolean> {
		const binding = await this.runWrite("bind_goal", () => apiBindCourseGoal(courseId, goalId), ok("course.success.goalBound"));
		if (!binding) return false;
		await Promise.all([
			this.courseScoped(courseId) ? this.loadCourseLearner(courseId) : Promise.resolve(),
			this.loadDetailIfCurrent(courseId),
		]);
		return true;
	}

	async unbindGoal(courseId: string, goalId: string): Promise<boolean> {
		const done = await this.runWrite("unbind_goal", async () => {
			await apiUnbindCourseGoal(courseId, goalId);
			return true;
		}, ok("course.success.goalUnbound"));
		if (!done) return false;
		await Promise.all([
			this.courseScoped(courseId) ? this.loadCourseLearner(courseId) : Promise.resolve(),
			this.loadDetailIfCurrent(courseId),
		]);
		return true;
	}

	private loadDetailIfCurrent(courseId: string): Promise<void> {
		return this.courseScoped(courseId) ? this.loadDetail(courseId) : Promise.resolve();
	}

	async saveSettings(courseId: string, dailyMinutes: number): Promise<boolean> {
		const settings = await this.runWrite("save_settings", () => putCourseSettings(courseId, dailyMinutes), ok("course.success.settingsSaved"));
		if (!settings) return false;
		if (this.courseScoped(courseId)) {
			// The server's answer is the newest truth for this field: retire any
			// settings read still in flight so it cannot restore the old budget.
			this._courseSettingsTicket += 1;
			this.courseSettings = settings;
			this.notify();
		}
		await Promise.all([this.loadDaily(), this.loadCourseDaily(courseId)]);
		return true;
	}

	async createPlan(
		courseId: string,
		input: {
			title: string;
			description?: string;
			goal_id?: string | null;
			target_date?: string | null;
			daily_minutes?: number | null;
			stages?: StageDraft[];
			tasks?: TaskDraft[];
		},
	): Promise<PlanStructure | StudyPlan | null> {
		const created = await this.runWrite("create_plan", () => apiCreatePlan(courseId, input), ok("course.success.planCreated"));
		if (!created) return null;
		await this.refreshPlanDomains(courseId);
		return created;
	}

	async generatePlan(
		courseId: string,
		input: { basis: "course_material" | "model_knowledge"; daily_minutes?: number; target_date?: string; foundation?: string },
	): Promise<PlanDetail | null> {
		const key = `generate_plan:${courseId}`;
		const requestId = this._requestIds.get(key) ?? newRequestId();
		this._requestIds.set(key, requestId);
		const result = await this.runWrite(
			"generate_plan",
			() => apiGeneratePlan(courseId, { ...input, request_id: requestId }),
			ok("course.success.planGenerated"),
		);
		if (!result) return null;
		this._requestIds.delete(key);
		await this.refreshPlanDomains(courseId);
		return result;
	}

	async saveDraft(
		courseId: string,
		planId: string,
		input: {
			expected_revision: number;
			title?: string;
			description?: string;
			target_date?: string | null;
			daily_minutes?: number | null;
			stages: StageDraft[];
			tasks?: TaskDraft[];
		},
	): Promise<PlanStructure | null> {
		const saved = await this.runWrite(
			"save_draft",
			() => apiReplacePlanDraft(courseId, planId, input),
			ok("course.success.draftSaved"),
			async () => {
				await this.loadPlans(courseId);
				await this.loadPlanDetail(courseId, planId);
			},
		);
		if (!saved) return null;
		await this.refreshPlanDomains(courseId, planId);
		return saved;
	}

	async confirmPlan(courseId: string, planId: string, expectedRevision: number, replaceActive: boolean): Promise<boolean> {
		const confirmed = await this.runWrite(
			"confirm_plan",
			() => apiConfirmPlan(courseId, planId, { expected_revision: expectedRevision, replace_active: replaceActive }),
			ok("course.success.planConfirmed"),
			async () => {
				await this.loadPlans(courseId);
				await this.loadPlanDetail(courseId, planId);
			},
		);
		if (!confirmed) return false;
		await this.refreshPlanDomains(courseId, planId);
		await Promise.all([this.loadDaily(), this.loadCourseDaily(courseId)]);
		return true;
	}

	async reorderTasks(courseId: string, planId: string, expectedRevision: number, taskIds: string[]): Promise<boolean> {
		const result = await this.runWrite(
			"reorder_tasks",
			() => apiReorderPlanTasks(courseId, planId, { expected_revision: expectedRevision, task_ids: taskIds }),
			ok("course.success.tasksReordered"),
			async () => {
				await this.loadPlanDetail(courseId, planId);
			},
		);
		if (!result) return false;
		await this.refreshPlanDomains(courseId, planId);
		return true;
	}

	async applySuggestion(courseId: string, planId: string, suggestion: PlanSuggestion, expectedRevision: number): Promise<boolean> {
		const applied = await this.runWrite(
			"apply_suggestion",
			() => apiApplyPlanSuggestion(courseId, planId, suggestion.suggestion_id, {
				type: suggestion.type,
				expected_revision: expectedRevision,
			}),
			ok("course.success.suggestionApplied"),
			async () => {
				await this.loadPlanDetail(courseId, planId);
				await this.loadSuggestions(courseId, planId);
			},
		);
		if (!applied) return false;
		await this.refreshPlanDomains(courseId, planId);
		await this.loadSuggestions(courseId, planId);
		return true;
	}

	async updateTaskStatus(courseId: string, taskId: string, status: TaskStatus): Promise<LearningTask | null> {
		const updated = await this.runWrite(
			"update_task",
			() => apiUpdateTask(courseId, taskId, { status }),
			status === "completed" ? ok("course.success.taskCompleted") : ok("course.success.taskUpdated"),
		);
		if (!updated) return null;
		await Promise.all([
			this.loadDetailIfCurrent(courseId),
			this.courseScoped(courseId) ? this.loadCourseSessions(courseId) : Promise.resolve(),
			this.loadDaily(),
			this.loadCourseDaily(courseId),
		]);
		return updated;
	}

	async uploadSource(courseId: string, input: { fileName: string; mimeType?: string; dataBase64: string; title?: string }): Promise<boolean> {
		const uploaded = await this.runWrite(
			"upload_source",
			() => uploadCourseSource(courseId, input),
			ok("course.success.sourceUploaded"),
		);
		if (!uploaded) return false;
		await this.loadSources(courseId);
		await this.loadDetailIfCurrent(courseId);
		return true;
	}

	async retrySource(courseId: string, sourceId: string): Promise<boolean> {
		const retried = await this.runWrite(
			"retry_source",
			() => retryCourseSource(courseId, sourceId),
			ok("course.success.sourceRetried"),
		);
		if (!retried) return false;
		await this.loadSources(courseId);
		return true;
	}

	async bindSource(courseId: string, sourceId: string): Promise<boolean> {
		const binding = await this.runWrite("bind_source", () => apiBindCourseSource(courseId, sourceId), ok("course.success.sourceBound"));
		if (!binding) return false;
		await Promise.all([
			this.loadSources(courseId),
			this.loadUnclassified(),
			this.loadSourceCandidates(courseId),
			this.loadDetailIfCurrent(courseId),
		]);
		return true;
	}

	async unbindSource(courseId: string, sourceId: string): Promise<boolean> {
		const done = await this.runWrite("unbind_source", async () => {
			await unbindCourseSource(courseId, sourceId);
			return true;
		}, ok("course.success.sourceUnbound"));
		if (!done) return false;
		await Promise.all([
			this.loadSources(courseId),
			this.loadUnclassified(),
			this.loadSourceCandidates(courseId),
			this.loadDetailIfCurrent(courseId),
		]);
		return true;
	}

	private _requestIds = new Map<string, string>();

	/**
	 * Start or resume the AI session for one course task.
	 *
	 * The request id is stable per (course, task) until the call succeeds, so a
	 * double click or a retried request converges on one session. A failure
	 * returns `null` and creates nothing on the client: the caller must not
	 * navigate to a session that the server never bound.
	 */
	async startLearning(courseId: string, taskId: string | null): Promise<LearningStartResult | null> {
		const key = `${courseId}:${taskId ?? "free"}`;
		const requestId = this._requestIds.get(key) ?? newRequestId();
		this._requestIds.set(key, requestId);
		if (this.pendingAction) return null;
		const id = ++this._writeSeq;
		const epoch = this._writeEpoch;
		this._pendingWrite = { id, epoch };
		this.pendingAction = "start_learning";
		this.feedback = null;
		this.notify();
		try {
			const result = await startCourseLearning(courseId, { task_id: taskId, request_id: requestId });
			this._requestIds.delete(key);
			if (this.writeStillRelevant(id, epoch)) this.feedback = null;
			return result;
		} catch (err) {
			if (this.writeStillRelevant(id, epoch)) {
				const detail = feedbackFor(err);
				const startCode = courseErrorCode(err);
				this.feedback = {
					tone: "error",
					message: detail.message,
					messageKey: detail.messageKey,
					...(startCode ? { code: startCode } : {}),
				};
			}
			return null;
		} finally {
			if (this._pendingWrite?.id === id) {
				this._pendingWrite = null;
				this.pendingAction = null;
				this.notify();
			}
		}
	}

	/** Re-read every plan-related list after a plan write. */
	private async refreshPlanDomains(courseId: string, planId?: string): Promise<void> {
		await Promise.all([
			this.loadPlans(courseId),
			planId ? this.loadPlanDetail(courseId, planId) : Promise.resolve(),
			this.loadDetailIfCurrent(courseId),
		]);
	}

	/** Reset everything (tests and a full reload). */
	reset(): void {
		this._coursesTicket += 1;
		this._dailyTicket += 1;
		this._courseDailyTicket += 1;
		this._detailTicket += 1;
		this._plansTicket += 1;
		this._planDetailTicket += 1;
		this._suggestionsTicket += 1;
		this._sourcesTicket += 1;
		this._unclassifiedTicket += 1;
		this._courseSessionsTicket += 1;
		this._courseLearnerTicket += 1;
		this._courseSettingsTicket += 1;
		this._sourceCandidatesTicket += 1;
		this._sessionContextTicket += 1;
		this._deletionPreviewTicket += 1;
		this._writeEpoch += 1;
		this._pendingWrite = null;
		this._dailyController?.abort();
		this._courseController?.abort();
		this._sessionContextController?.abort();
		this._deletionPreviewController?.abort();
		this._dailyController = null;
		this._courseController = null;
		this._sessionContextController = null;
		this._deletionPreviewController = null;
		this._requestIds.clear();
		this._stageLabels.clear();
		this.courses = [];
		this.coursesLoading = false;
		this.coursesError = null;
		this.daily = null;
		this.dailyLoading = false;
		this.dailyError = null;
		this.courseDaily = null;
		this.courseDailyLoading = false;
		this.courseDailyError = null;
		this.selectedCourseId = null;
		this.detail = null;
		this.detailLoading = false;
		this.detailError = null;
		this.plans = [];
		this.plansLoading = false;
		this.plansError = null;
		this.planDetail = null;
		this.planDetailLoading = false;
		this.planDetailError = null;
		this.suggestions = null;
		this.suggestionsLoading = false;
		this.suggestionsError = null;
		this.sources = [];
		this.sourcesLoading = false;
		this.sourcesError = null;
		this.unclassified = null;
		this.unclassifiedLoading = false;
		this.unclassifiedError = null;
		this.courseSessions = null;
		this.courseSessionsLoading = false;
		this.courseSessionsError = null;
		this.courseLearner = null;
		this.courseLearnerLoading = false;
		this.courseLearnerError = null;
		this.courseSettings = null;
		this.sourceCandidates = [];
		this.sourceCandidatesLoading = false;
		this.sourceCandidatesError = null;
		this.deletionPreview = null;
		this.deletionPreviewLoading = false;
		this.deletionPreviewError = null;
		this.sessionContexts = {};
		this.pendingAction = null;
		this.feedback = null;
		this.notify();
	}
}

export const coursesStore = new CoursesStoreImpl();

/** Helpers shared by the course pages (pure, no store state). */
export function courseStatusLabel(status: CourseStatus): string {
	switch (status) {
		case "in_progress": return "进行中";
		case "paused": return "已暂停";
		case "completed": return "已完成";
		case "archived": return "已归档";
	}
}

export function planStatusLabel(status: StudyPlan["status"]): string {
	switch (status) {
		case "draft": return "草稿";
		case "active": return "启用中";
		case "completed": return "已完成";
		case "archived": return "已归档";
	}
}

export function taskStatusLabel(status: TaskStatus): string {
	switch (status) {
		case "pending": return "未开始";
		case "in_progress": return "进行中";
		case "completed": return "已完成";
	}
}

export function difficultyLabel(difficulty: LearningTask["difficulty"]): string {
	switch (difficulty) {
		case "basic": return "基础";
		case "standard": return "标准";
		case "challenge": return "挑战";
	}
}

export function sourceStatusLabel(status: string | undefined): string {
	switch (status) {
		case "indexed": return "已索引";
		case "extracted": return "已解析，待索引";
		case "pending": return "处理中";
		case "error": return "解析失败";
		default: return "状态未知";
	}
}

export type { CourseDailyPlan, CourseDetail, CourseGoalBinding, CourseSourceView, DailyPlanSnapshot, LearningTask, PlanListItem, StudyPlan };
