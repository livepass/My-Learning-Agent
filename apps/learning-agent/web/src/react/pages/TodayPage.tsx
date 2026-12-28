import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, Plus, History, ListChecks, Lightbulb, ChevronRight, CalendarDays } from "lucide-react";
import { currentLocale } from "../../i18n/index.js";
import type { CourseDailyPlan, DailyPlanItem } from "../../api/courses.js";
import type { LearningRecommendation } from "../../types/learner.js";
import { learnerStore } from "../../stores/learner-store.js";
import { sessionsStore } from "../../stores/sessions-store.js";
import { coursesStore } from "../../stores/courses-store.js";
import { useStoreSnapshot } from "../hooks.js";
import { Button, Dialog } from "../ui/index.js";
import { navigate } from "../shell/navigation.js";
import { isActionableReviewDue } from "../../utils/review-eligibility.js";
import { isDailyVisible } from "../../utils/session-visibility.js";
import { CourseCard, pickCurrentTask } from "../courses/CourseCard.js";
import { CreateCourseDialog } from "../courses/CreateCourseDialog.js";
import { DeletionDialog, type DeletionTarget } from "../courses/DeletionDialog.js";
import { useCourseErrorText, useCourseFeedbackText } from "../courses/use-course-error-text.js";
import { WorkspaceNotice } from "../WorkspaceNotice.js";
import { TodayHero, type TodayHeroVariant } from "./TodayHero.js";
import { selectPrimaryCourse } from "./today-primary-course.js";
import {
	TodayAdvice,
	TodayCourses,
	TodayEmpty,
	TodayError,
	TodayGoal,
	TodayReviews,
	TodaySessions,
	TodaySkeleton,
} from "./TodayPanels.js";

/**
 * 今日学习 — direction B (course-driven).
 *
 * The page keeps every existing source and write path:
 *   - `coursesStore`: course rows / daily plan / start / resume / create;
 *   - `learnerStore`: next-step recommendations and due reviews;
 *   - `sessionsStore`: the recent-conversation list.
 *
 * What changed is composition, not data: one primary course surface
 * prioritizing actionable in-progress work, then the remaining tasks, advice, due
 * reviews and the course / session / goal panels. Starting a task still waits
 * for `POST /learning/start` to return a bound session before navigating.
 */
export function TodayPage() {
	const { t } = useTranslation();
	const courseErrorText = useCourseErrorText();
	const courseFeedbackText = useCourseFeedbackText();

	const { profile, profileLoading, profileError } = useStoreSnapshot(learnerStore, () => ({
		profile: learnerStore.profile,
		profileLoading: learnerStore.isLoading,
		profileError: learnerStore.error,
	}));
	const { recommendations, recommendationsLoading, recommendationsError } = useStoreSnapshot(learnerStore, () => ({
		recommendations: learnerStore.recommendations,
		recommendationsLoading: learnerStore.recommendationsLoading,
		recommendationsError: learnerStore.recommendationsError,
	}));
	const { sessions, sessionsLoading, currentSessionId } = useStoreSnapshot(sessionsStore, () => ({
		sessions: sessionsStore.sessions,
		sessionsLoading: sessionsStore.isLoading,
		currentSessionId: sessionsStore.currentSessionId,
	}));
	const courseState = useStoreSnapshot(coursesStore, () => ({
		courses: coursesStore.courses,
		coursesLoading: coursesStore.coursesLoading,
		coursesError: coursesStore.coursesError,
		daily: coursesStore.daily,
		dailyLoading: coursesStore.dailyLoading,
		dailyError: coursesStore.dailyError,
		pendingAction: coursesStore.pendingAction,
		feedback: coursesStore.feedback,
	}));

	const [agenda, setAgenda] = useState(false);
	const [createOpen, setCreateOpen] = useState(false);
	const [pendingTask, setPendingTask] = useState<{ courseId: string; taskId: string } | null>(null);
	const [pendingResume, setPendingResume] = useState<string | null>(null);
	const [lastAttempt, setLastAttempt] = useState<{ courseId: string; taskId: string } | null>(null);
	const [deletionTarget, setDeletionTarget] = useState<DeletionTarget | null>(null);
	const [showAllTasks, setShowAllTasks] = useState(false);
	const startErrorRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		void learnerStore.load();
		void learnerStore.loadRecommendations();
		void sessionsStore.load();
		void coursesStore.loadCourses();
		void coursesStore.loadDaily();
	}, []);

	// T13: the default page's first data pass settled and the course surface is
	// interactive (including the error/empty state, which is also interactive).
	const t13ReportedRef = useRef(false);
	useEffect(() => {
		if (t13ReportedRef.current) return;
		// Read the stores directly: the first render still sees the pre-load
		// snapshot, while the load functions already flipped these flags true.
		if (coursesStore.coursesLoading || coursesStore.dailyLoading || sessionsStore.isLoading || learnerStore.isLoading) return;
		if (!coursesStore.daily && !coursesStore.coursesError && !coursesStore.dailyError) return;
		t13ReportedRef.current = true;
		window.innoDesktop?.reportStartupPhase?.("T13");
	}, [courseState.coursesLoading, courseState.dailyLoading, sessionsLoading, profileLoading, courseState.daily, courseState.coursesError, courseState.dailyError]);

	const visibleCourses = useMemo(
		() => courseState.courses.filter((course) => course.status !== "archived"),
		[courseState.courses],
	);
	const archivedCount = courseState.courses.length - visibleCourses.length;
	const dailyByCourse = useMemo(() => {
		const map = new Map<string, CourseDailyPlan>();
		for (const plan of courseState.daily?.courses ?? []) map.set(plan.course_id, plan);
		return map;
	}, [courseState.daily]);
	/** E5.1: recommendation cards name the course they belong to. */
	const courseTitleById = useMemo(
		() => new Map(courseState.courses.map((course) => [course.course_id, course.title])),
		[courseState.courses],
	);
	// Tier order lives in `selectPrimaryCourse`: in-progress work first, then any
	// next task, then other active courses, and only then paused/completed
	// records. `updated_at` only orders courses inside the same tier.
	const primaryCourse = useMemo(
		() => selectPrimaryCourse(visibleCourses, dailyByCourse),
		[visibleCourses, dailyByCourse],
	);
	const primaryDaily = primaryCourse ? dailyByCourse.get(primaryCourse.course_id) : undefined;
	const primaryTask = pickCurrentTask(primaryDaily);

	const taskRefs = useMemo(() => {
		const refs: Array<{ item: Extract<DailyPlanItem, { kind: "task" }>; plan: CourseDailyPlan }> = [];
		for (const plan of courseState.daily?.courses ?? []) {
			for (const item of plan.items) {
				if (item.kind === "task") refs.push({ item, plan });
			}
		}
		return refs;
	}, [courseState.daily]);

	// GET /courses/daily excludes completed tasks from items. A completed
	// *plan* is explicitly reported by the server, not inferred from items.
	const planCompleted = primaryDaily?.status === "all_completed";
	const restTaskRefs = primaryTask
		? taskRefs.filter((ref) => ref.item.task_id !== primaryTask.task_id)
		: taskRefs;
	// Keep the first screen at three cards: two remaining tasks plus the review
	// card. Extra tasks stay one click away instead of pushing the grid into a
	// lone fourth column.
	const visibleRestTaskRefs = showAllTasks ? restTaskRefs : restTaskRefs.slice(0, 2);

	const dueReviews = useMemo(() => {
		const now = Date.now();
		// Same evidence standard as GET /api/learner/recommendations.
		return (profile?.knowledge_states ?? [])
			.filter((state) => isActionableReviewDue(state, now))
			.sort((a, b) => Date.parse(a.review_due_at!) - Date.parse(b.review_due_at!));
	}, [profile]);

	const activeGoals = useMemo(
		() => (profile?.goals ?? []).filter((goal) => goal.status === "active").sort((a, b) => b.priority - a.priority),
		[profile],
	);
	const visibleSessions = useMemo(() => sessions.filter(isDailyVisible), [sessions]);
	const recentSessions = useMemo(() => visibleSessions.slice(0, 3), [visibleSessions]);

	const coursesPending = courseState.coursesLoading && courseState.courses.length === 0;
	const dailyPending = courseState.dailyLoading && !courseState.daily;
	const mainPending = coursesPending || dailyPending;
	const coursesFailed = !courseState.coursesLoading && Boolean(courseState.coursesError) && courseState.courses.length === 0;
	const dailyFailed = !courseState.dailyLoading && Boolean(courseState.dailyError) && !courseState.daily;
	const noCourses = !courseState.coursesLoading && !coursesFailed && visibleCourses.length === 0;

	const heroVariant: TodayHeroVariant = primaryCourse
		? primaryCourse.status === "paused"
			? "paused"
			: primaryDaily?.status === "no_active_plan"
				? "no-plan"
				: primaryDaily?.status === "empty_plan"
					? "empty-plan"
					: planCompleted
						? "done"
						: primaryTask
							? "task"
							: "course"
		: "course";

	const anyWrite = Boolean(courseState.pendingAction);
	const startBusy = Boolean(pendingTask) || Boolean(pendingResume) || courseState.pendingAction === "start_learning" || courseState.pendingAction === "resume_course";

	const openCourse = (courseId: string, view: "plan" | "library" | "records" | "overview" = "plan") => {
		navigate("course", { history: "push", course: { id: courseId, view } });
	};

	/**
	 * A failed start owns the retry banner. Any other write retires it first, so
	 * an archive / delete / resume failure is reported as 「操作未完成」 instead
	 * of being mislabelled as a learning-session failure.
	 */
	const clearStartAttempt = () => setLastAttempt(null);

	const openCreate = () => {
		clearStartAttempt();
		setCreateOpen(true);
	};

	const openSession = (id: string) => {
		// One history entry: the page and the conversation are written together,
		// so Back returns here instead of stepping through an empty learn page.
		navigate("learn", { history: "push", session: id });
		void sessionsStore.openSession(id, { historyMode: "none" });
	};

	const startReview = (conceptId: string, courseId?: string) => {
		// Navigation only: the practice page re-reads the L1 profile and refuses a
		// stale concept before any model call. No session is created here.
		navigate("practice", {
			history: "push",
			session: currentSessionId ?? null,
			review: { conceptId, ...(courseId ? { courseId } : {}) },
		});
		if (currentSessionId) void sessionsStore.openSession(currentSessionId, { historyMode: "none" });
	};

	const openRecommendation = (item: LearningRecommendation) => {
		// E5.1: navigation only — the target page re-reads the L1 profile and
		// refuses a stale card before any model call or question generation.
		if (item.action === "learn") {
			navigate("learn", {
				history: "push",
				learn: { courseId: item.course_id ?? null, session: null },
				actionIntent: {
					action: "learn",
					conceptId: item.concept_id,
					...(item.course_id ? { courseId: item.course_id } : {}),
					reasonCode: item.reason_code,
				},
			});
		} else if (item.action === "review") {
			navigate("practice", {
				history: "push",
				session: currentSessionId ?? null,
				review: {
					conceptId: item.concept_id,
					...(item.course_id ? { courseId: item.course_id } : {}),
				},
			});
			if (currentSessionId) void sessionsStore.openSession(currentSessionId, { historyMode: "none" });
		} else {
			navigate("practice", {
				history: "push",
				actionIntent: {
					action: item.action,
					conceptId: item.concept_id,
					...(item.course_id ? { courseId: item.course_id } : {}),
					reasonCode: item.reason_code,
				},
			});
		}
	};

	/** Start or resume the bound AI session, then show it. Never the reverse. */
	const startCourseLearning = async (courseId: string, taskId: string) => {
		setPendingTask({ courseId, taskId });
		setLastAttempt({ courseId, taskId });
		try {
			const result = await coursesStore.startLearning(courseId, taskId);
			if (!result) return;
			// The retry banner belongs to the failed attempt only; a success must
			// not leave an old course/task around for a later unrelated failure.
			setLastAttempt(null);
			navigate("learn", { history: "push", session: result.session.session_id });
			await sessionsStore.openSession(result.session.session_id, { historyMode: "none" });
			await coursesStore.loadSessionContext(result.session.session_id);
			coursesStore.recordStartWarnings(result.session.session_id, result.warnings);
		} finally {
			setPendingTask(null);
		}
	};

	/** Status only: resuming never opens a session or creates a learning record. */
	const resumeCourse = async (courseId: string) => {
		clearStartAttempt();
		setPendingResume(courseId);
		try {
			await coursesStore.resumeCourse(courseId);
		} finally {
			setPendingResume(null);
		}
	};

	const retryStart = () => {
		if (!lastAttempt) return;
		void startCourseLearning(lastAttempt.courseId, lastAttempt.taskId);
	};

	const openArchive = () => navigate("settings", { history: "push", settingsTab: "archive" });

	const now = new Date();
	// Count visible conversations by local creation date. A chat is not proof
	// of an independent attempt, and a calendar day need not span 24 hours.
	const week = Array.from({ length: 7 }, (_, index) => {
		const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + index);
		return { day, count: visibleSessions.filter(s => new Date(s.createdAt).toDateString() === day.toDateString()).length };
	});
	const maxCount = Math.max(1, ...week.map(day => day.count));
	const dateText = `${now.toLocaleDateString(currentLocale(), { year: "numeric", month: "long", day: "numeric" })} · ${now.toLocaleDateString(currentLocale(), { weekday: "long" })}`;

	const reviewPanel = (
		<TodayReviews
			reviews={dueReviews}
			onReview={startReview}
			onKnowledge={() => navigate("profile", { history: "push" })}
		/>
	);

	const pageFeedback = !createOpen && courseState.feedback && courseState.feedback.tone !== "success"
		? courseState.feedback
		: null;
	const pageFeedbackText = courseFeedbackText(pageFeedback);
	// A daily-plan outage is not a course-list outage: the shared 503 copy talks
	// about course data, so the plan failure gets its own sentence while keeping
	// a specific server error (404/409) when one exists.
	const dailyErrorKey = courseState.dailyError?.messageKey;
	const dailyErrorMessage = dailyErrorKey === "course.error.unavailable" || dailyErrorKey === "course.error.generic"
		? t("today.errorUi.dailyBody")
		: courseErrorText(courseState.dailyError) ?? t("today.errorUi.body");

	// Announce failed starts to keyboard/screen-reader users while preserving
	// scroll position; the underlying coursesStore already prevents duplicates.
	useEffect(() => {
		if (pageFeedback && lastAttempt) startErrorRef.current?.focus({ preventScroll: true });
	}, [pageFeedback, lastAttempt]);

	const remainingMeta = dueReviews.length > 0
		? t("today.remaining.meta", { tasks: restTaskRefs.length, reviews: dueReviews.length })
		: t("today.remaining.metaNoReviews", { tasks: restTaskRefs.length });

	return (
		<>
			<div className="mla-today">
				<WorkspaceNotice />
				<div className="mla-today-head">
					<div>
						<p>{dateText}</p>
						<h1>{t("today.header.title")}</h1>
					</div>
					<div className="mla-inline">
					<Button
						variant={primaryCourse ? "secondary" : "primary"}
						size="sm"
						onClick={openCreate}
						aria-label={t("today.courses.create")}
						disabled={anyWrite}
					>
						<Plus size={14} aria-hidden="true" />
						<span className="mla-today-create-label">{t("today.courses.create")}</span>
					</Button>
					{primaryCourse && !mainPending && !coursesFailed && !dailyFailed && (
						<Button variant="primary" aria-label={t("zhiyu.plan")} onClick={() => setAgenda(true)}>
							<CalendarDays size={16} /><span className="mla-today-create-label">{t("zhiyu.plan")}</span>
						</Button>
					)}
					</div>
				</div>

				{primaryCourse && !mainPending && !coursesFailed && !dailyFailed && (
					<div className="mla-metrics">
						<Button variant="ghost" onClick={() => setAgenda(true)}>
							<ListChecks /><span>{t("zhiyu.tasks")}<strong>{taskRefs.length}</strong></span><ChevronRight />
						</Button>
						<Button variant="ghost" onClick={() => document.getElementById("today-reviews-title")?.scrollIntoView({ block: "center" })}>
							<History /><span>{t("zhiyu.reviews")}<strong>{profile && !profileError ? dueReviews.length : "—"}</strong></span><ChevronRight />
						</Button>
						<Button variant="ghost" onClick={() => navigate("profile", { history: "push" })}>
							<Lightbulb /><span>{t("zhiyu.issues")}<strong>{profile && !profileError
								? profile.misconceptions.filter(item => item.status !== "resolved").length : "—"}</strong></span><ChevronRight />
						</Button>
					</div>
				)}
				{agenda && <Dialog label={t("zhiyu.plan")} className="mla-dialog" onClose={() => setAgenda(false)}>
					<div className="mla-dialog-body">
						<h2>{t("zhiyu.plan")}</h2>
						{taskRefs.length === 0 && <p>{t("today.hero.noTasksReason")}</p>}
						{taskRefs.map(({ item, plan }) => (
							<div className="mla-agenda-row" key={plan.course_id + item.task_id}>
								<div><span className="mla-small mla-muted">{courseTitleById.get(plan.course_id)}</span>
									<p>{item.title}</p></div>
								<Button size="xs" onClick={() => { setAgenda(false); openCourse(plan.course_id); }}>{t("course.card.view")}</Button>
							</div>
						))}
						<Button onClick={() => setAgenda(false)}>{t("common.close")}</Button>
					</div>
				</Dialog>}
				{mainPending ? (
					<TodaySkeleton />
				) : coursesFailed ? (
					<TodayError
						title={t("today.errorUi.title")}
						message={courseErrorText(courseState.coursesError) ?? t("today.errorUi.body")}
						onRetry={() => void coursesStore.loadCourses()}
						onArchive={openArchive}
					/>
				) : noCourses ? (
					<TodayEmpty
						archivedCount={archivedCount}
						onCreate={openCreate}
						onArchive={openArchive}
					/>
				) : dailyFailed ? (
					<TodayError
						title={t("today.errorUi.dailyTitle")}
						message={dailyErrorMessage}
						onRetry={() => void coursesStore.loadDaily()}
						onArchive={openArchive}
					/>
				) : primaryCourse ? (
					<TodayHero
						variant={heroVariant}
						course={primaryCourse}
						daily={primaryDaily}
						task={primaryTask}
						busy={
							(Boolean(primaryTask) && pendingTask?.taskId === primaryTask!.task_id) ||
							pendingResume === primaryCourse.course_id
						}
						disabled={startBusy || anyWrite}
						reviewCount={dueReviews.length}
						onStart={() => {
							if (primaryTask) void startCourseLearning(primaryCourse.course_id, primaryTask.task_id);
						}}
						onResume={() => void resumeCourse(primaryCourse.course_id)}
						onOpen={() => openCourse(primaryCourse.course_id)}
						onPlan={() => openCourse(primaryCourse.course_id, "plan")}
						onRecords={() => openCourse(primaryCourse.course_id, "records")}
						onLearn={() => navigate("learn", { history: "push" })}
					/>
				) : null}

				{courseState.coursesError && courseState.courses.length > 0 ? (
					<div className="mla-today-alert" role="alert">
						<AlertCircle size={16} aria-hidden="true" />
						<div>
							<strong>{t("today.errorUi.title")}</strong>
							<p>{courseErrorText(courseState.coursesError)}</p>
						</div>
						<Button size="xs" onClick={() => void coursesStore.loadCourses()}>{t("today.retry")}</Button>
					</div>
				) : null}

				{courseState.dailyError && courseState.daily ? (
					<div className="mla-today-alert" role="alert">
						<AlertCircle size={16} aria-hidden="true" />
						<div>
							<strong>{t("today.errorUi.dailyTitle")}</strong>
							<p>{courseErrorText(courseState.dailyError)}</p>
						</div>
						<Button size="xs" onClick={() => void coursesStore.loadDaily()}>{t("today.retry")}</Button>
					</div>
				) : null}

				{pageFeedback ? (
					<div className="mla-today-alert" role="alert" tabIndex={lastAttempt ? -1 : undefined} ref={startErrorRef}>
						<AlertCircle size={16} aria-hidden="true" />
						<div>
							<strong>{lastAttempt ? t("today.startError.title") : t("today.errorUi.actionFailed")}</strong>
							<p>{pageFeedbackText}</p>
						</div>
						{lastAttempt ? (
							<Button size="xs" disabled={anyWrite} onClick={retryStart}>
								{t("today.startError.retry")}
							</Button>
						) : null}
					</div>
				) : null}

				<div className="mla-today-next">
				<div className="mla-next-list">
				{restTaskRefs.length > 0 && !mainPending && !coursesFailed && !noCourses && !dailyFailed ? (
					<section className="mla-today-section" aria-labelledby="today-remaining-title">
						<div className="mla-today-section-head">
							<h2 id="today-remaining-title">{t("today.remaining.title")}</h2>
							<div className="mla-today-section-meta">
								<span>{remainingMeta}</span>
								{restTaskRefs.length > 2 ? (
									<Button
										variant="ghost"
										size="xs"
										aria-expanded={showAllTasks}
										onClick={() => setShowAllTasks((value) => !value)}
									>
										{showAllTasks
											? t("today.adviceUi.collapse")
											: t("today.remaining.more", { count: restTaskRefs.length - 2 })}
									</Button>
								) : null}
							</div>
						</div>
						<div className="mla-today-grid">
							{visibleRestTaskRefs.map(({ item, plan }) => {
								const course = visibleCourses.find((candidate) => candidate.course_id === plan.course_id);
								if (!course) return null;
								return (
									<CourseCard
										key={item.task_id}
										course={course}
										daily={plan}
										task={item}
										busy={Boolean(pendingTask && pendingTask.courseId === course.course_id && pendingTask.taskId === item.task_id)}
										disabled={startBusy || anyWrite}
										onStart={() => void startCourseLearning(course.course_id, item.task_id)}
										onOpen={() => openCourse(course.course_id)}
									/>
								);
							})}
							{reviewPanel}
						</div>
					</section>
				) : (
					<div className="mla-today-reviews-standalone">{reviewPanel}</div>
				)}

				</div>
				<div className="mla-next-list">
						{!sessionsLoading && visibleSessions.length > 0 && (
							<section className="mla-footprint">
								<h2>{t("zhiyu.footprint")}</h2>
								<p className="mla-small mla-muted">{t("zhiyu.recent")}</p>
								<div className="mla-week">
									{week.map(({ day, count }, index) => (
										<div key={day.toDateString()}>
											<span>{count}</span>
											<i aria-hidden="true" style={{ height: (count / maxCount * 76) + "px" }} />
											<span>{index === 6 ? t("zhiyu.today") : day.toLocaleDateString(currentLocale(), { weekday: "short" })}</span>
										</div>
									))}
								</div>
							</section>
						)}
				<TodayAdvice
					snapshot={recommendations}
					loading={recommendationsLoading}
					error={recommendationsError}
					courseTitleById={courseTitleById}
					onOpen={openRecommendation}
				/>

				</div>
				</div>
				<div className={`mla-today-lower${visibleCourses.length === 0 ? " mla-today-lower--solo" : ""}`}>
					{visibleCourses.length > 0 ? (
						<TodayCourses
							courses={visibleCourses}
							dailyByCourse={dailyByCourse}
							disabled={anyWrite}
							onOpen={openCourse}
							onArchive={(courseId) => {
								clearStartAttempt();
								void coursesStore.archiveCourse(courseId);
							}}
							onDelete={(course) => {
								clearStartAttempt();
								setDeletionTarget({
									kind: "course",
									courseId: course.course_id,
									title: course.title,
								});
							}}
						/>
					) : null}
					<div className="mla-today-aside">
						<TodaySessions
							sessions={recentSessions}
							loading={sessionsLoading}
							total={visibleSessions.length}
							onOpen={openSession}
							onAll={() => navigate("learn", { history: "push" })}
						/>
						<TodayGoal
							goal={activeGoals[0]}
							loading={profileLoading}
							error={profileError}
							moreGoals={Math.max(0, activeGoals.length - 1)}
							onOpen={() => navigate("profile", { history: "push" })}
						/>
					</div>
				</div>
			</div>

			<CreateCourseDialog
				open={createOpen}
				pending={courseState.pendingAction === "create_course"}
				error={createOpen && courseState.feedback?.tone === "error" ? courseFeedbackText(courseState.feedback) : null}
				onClose={() => setCreateOpen(false)}
				onCreate={async (input) => {
					const created = await coursesStore.createCourse(input);
					if (!created) return false;
					setCreateOpen(false);
					// A new course has no plan yet: land on its plan tab so the next
					// step (goals → material → plan) is one click away.
					openCourse(created.course_id, "plan");
					return true;
				}}
			/>

			{/* E4.7: deletion is a separate, two-step confirmation. The menu item
			    only opens this dialog; nothing is removed until 「永久删除」. */}
			<DeletionDialog
				target={deletionTarget}
				onClose={() => setDeletionTarget(null)}
				onArchive={async () => {
					if (!deletionTarget) return false;
					clearStartAttempt();
					return coursesStore.archiveCourse(deletionTarget.courseId);
				}}
			/>
		</>
	);
}
