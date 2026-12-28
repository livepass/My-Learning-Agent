import { useTranslation } from "react-i18next";
import { AlertCircle, CheckCircle2, Loader2, Play, Sparkles, Target } from "lucide-react";
import { Button } from "../ui/index.js";
import type { CourseDailyPlan, CourseSummary, DailyPlanItem } from "../../api/courses.js";
import { taskReasonText } from "./daily-plan-copy.js";

export type TodayHeroVariant = "task" | "paused" | "no-plan" | "empty-plan" | "done" | "course";

type DailyTask = Extract<DailyPlanItem, { kind: "task" }>;

/**
 * The single primary surface of the today page (direction B).
 *
 * The page decides which variant is true; this component never chooses a task
 * or a course state by itself. Every string is either a server field (title,
 * stage, minutes, progress) or a translated label.
 */
export function TodayHero({
	variant,
	course,
	daily,
	task,
	busy,
	disabled,
	reviewCount,
	onStart,
	onResume,
	onOpen,
	onPlan,
	onRecords,
	onLearn,
}: {
	variant: TodayHeroVariant;
	course: CourseSummary;
	daily: CourseDailyPlan | undefined;
	task?: DailyTask;
	busy: boolean;
	/**
	 * True while another write (start / resume / create / archive / delete) is
	 * in flight. Start and resume must reject clicks instead of queueing a
	 * second request; navigation stays available because it writes nothing.
	 */
	disabled: boolean;
	reviewCount: number;
	onStart: () => void;
	onResume: () => void;
	onOpen: () => void;
	onPlan: () => void;
	onRecords: () => void;
	onLearn: () => void;
}) {
	const { t } = useTranslation();
	const progress = daily?.task_progress;
	const stage = task?.stage_title ?? daily?.plan?.title;

	const badge = (() => {
		if (variant === "paused") return <><AlertCircle size={13} aria-hidden="true" />{t("today.hero.paused")}</>;
		if (variant === "no-plan") return <><Target size={13} aria-hidden="true" />{t("today.hero.noPlan")}</>;
		if (variant === "empty-plan") return <><Target size={13} aria-hidden="true" />{t("today.hero.emptyPlan")}</>;
		if (variant === "done") return <><CheckCircle2 size={13} aria-hidden="true" />{t("today.hero.done")}</>;
		/*
		 * UI-C01: the badge used to append the course title, and the heading below
		 * is that same title — the name appeared twice in one block. The badge now
		 * only marks the surface as today's main course.
		 */
		return <><Sparkles size={13} aria-hidden="true" />{t("today.hero.mainCourse")}</>;
	})();

	const title = (() => {
		if (variant === "task" && task) return task.title;
		// Plan completion names the course and comes from `daily.status`; it is
		// never inferred from an empty `items` array (completed tasks are filtered
		// out by the server before the snapshot is built).
		if (variant === "done") return t("today.hero.doneTitle", { title: course.title });
		return course.title;
	})();

	const meta = (() => {
		if (variant === "task" && task) {
			/*
			 * UI-C01: the badge no longer carries the course title, so the task
			 * hero names its course here instead. The stage is skipped when it is
			 * the course title (same rule as `TaskCover`), so the name appears once.
			 */
			const stageLabel = stage && stage !== course.title ? stage : null;
			return [course.title, stageLabel, t("course.card.minutes", { count: task.estimated_minutes })]
				.filter(Boolean)
				.join(" · ");
		}
		if (variant === "done") return daily?.plan?.title ?? "";
		/*
		 * UI-C01: the paused badge already says "课程已暂停"; the meta line added
		 * "已暂停" again. A paused hero now shows only its real plan name, if any.
		 */
		if (variant === "paused") return daily?.plan?.title ?? "";
		return [daily?.plan?.title, t(`course.status.${course.status}`)].filter(Boolean).join(" · ");
	})();

	const reason = (() => {
		if (variant === "task" && task) return taskReasonText(t, task.reason_code);
		if (variant === "paused") return t("today.hero.pausedReason");
		if (variant === "no-plan") return t("today.hero.noPlanReason");
		if (variant === "empty-plan") return t("today.hero.emptyPlanReason");
		if (variant === "done") {
			return reviewCount > 0
				? t("today.hero.doneReason", { count: reviewCount })
				: t("today.hero.doneReasonNone");
		}
		return t("today.hero.noTasksReason");
	})();

	return (
		<section
			className={`mla-today-hero${variant === "paused" || variant === "no-plan" || variant === "empty-plan" || variant === "course" ? " mla-today-hero--quiet" : ""}${variant === "done" ? " mla-today-hero--done" : ""}`}
			aria-labelledby="today-hero-title"
		>
			<div className="mla-today-hero-copy">
				<span className="mla-today-hero-badge">{badge}</span>
				<h2 id="today-hero-title">{title}</h2>
				{meta ? <p className="mla-today-hero-meta">{meta}</p> : null}
				<p className="mla-today-hero-reason">{reason}</p>

				{progress && progress.total > 0 ? (
					<div className="mla-today-hero-progress">
						<span className="mla-today-hero-track" aria-hidden="true">
							<span style={{ width: `${progress.percent}%` }} />
						</span>
						<span className="mla-today-sr">{t("course.card.taskProgress")}</span>
						{variant === "done" ? (
							<span>
								{t("today.hero.doneProgress", {
									completed: progress.completed,
									total: progress.total,
								})}
							</span>
						) : (
							<span>{progress.completed}/{progress.total} · {progress.percent}%</span>
						)}
					</div>
				) : null}

				<div className="mla-today-hero-actions">
					{variant === "task" ? (
						<Button variant="secondary" className="mla-today-hero-cta" disabled={busy || disabled} onClick={onStart}>
							{busy ? <Loader2 size={14} className="mla-spin" /> : <Play size={14} />}
							{task && (task.status === "in_progress" || task.reason_code === "in_progress")
								? t("course.card.continueLearning")
								: t("course.card.startLearning")}
						</Button>
					) : null}
					{variant === "paused" ? (
						<Button variant="secondary" className="mla-today-hero-cta" disabled={busy || disabled} onClick={onResume}>
							{busy ? <Loader2 size={14} className="mla-spin" /> : <Play size={14} />}
							{t("course.detail.resumeCourse")}
						</Button>
					) : null}
					{variant === "no-plan" ? (
						<Button variant="secondary" className="mla-today-hero-cta" onClick={onPlan}>
							<Target size={14} />
							{t("course.card.makePlan")}
						</Button>
					) : null}
					{variant === "empty-plan" ? (
						<Button variant="secondary" className="mla-today-hero-cta" onClick={onPlan}>
							<Target size={14} />
							{t("today.hero.openPlan")}
						</Button>
					) : null}
					{variant === "done" ? (
						<Button variant="secondary" className="mla-today-hero-cta" onClick={onRecords}>
							<CheckCircle2 size={14} />
							{t("today.hero.viewRecords")}
						</Button>
					) : null}
					{variant === "course" ? (
						<Button variant="secondary" className="mla-today-hero-cta" onClick={onOpen}>
							{t("course.card.view")}
						</Button>
					) : null}

					{variant === "task" || variant === "paused" || variant === "no-plan" || variant === "empty-plan" ? (
						<Button variant="ghost" className="mla-today-hero-ghost" onClick={onOpen}>
							{t("course.card.view")}
						</Button>
					) : null}
					{variant === "done" ? (
						<Button variant="ghost" className="mla-today-hero-ghost" onClick={onLearn}>
							{t("today.rail.goLearn")}
						</Button>
					) : null}
				</div>
			</div>

			<div className="mla-today-hero-art" aria-hidden="true">
				<HeroArt />
			</div>
		</section>
	);
}

function HeroArt() {
	return (
		<svg viewBox="0 0 360 166" fill="none" stroke="currentColor">
			<defs>
				<pattern id="zhiyu-grid" width="24" height="24" patternUnits="userSpaceOnUse">
					<path d="M24 0H0V24" opacity=".18" />
				</pattern>
				<linearGradient id="zhiyu-horizon" x2="0" y2="1">
					<stop stopColor="currentColor" stopOpacity=".18" />
					<stop offset="1" stopColor="currentColor" stopOpacity="0" />
				</linearGradient>
			</defs>
			<rect width="360" height="166" fill="url(#zhiyu-grid)" stroke="none" />
			<path d="M6 12Q180 272 354 12V166H6Z" fill="url(#zhiyu-horizon)" stroke="none" />
			{[0, 1, 2, 3, 4, 5].map(n => (
				<path key={n} d={`M6 ${12+n*18}Q180 ${272-n*18} 354 ${12+n*18}`} opacity={n ? .14 : .95} strokeWidth={n ? 1 : 2} />
			))}
			<g stroke="var(--inno-hero-point)" fill="var(--inno-hero-point)">
				<path d="M34 50L82 101L118 125L143 136L162 141L180 142" strokeWidth="2" fill="none" />
				{[[34,50],[82,101],[118,125],[143,136],[162,141],[180,142]].map(([cx,cy]) => (
					<circle key={cx} cx={cx} cy={cy} r="3" />
				))}
			</g>
		</svg>
	);
}
