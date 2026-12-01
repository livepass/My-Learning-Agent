import { useTranslation } from "react-i18next";
import { Loader2, Sparkles } from "lucide-react";
import { Badge, Button, EmptyState, inputCls } from "../../ui/index.js";
import { LearningActionSummary, type ResolvedLearningAction } from "../../learning/LearningActionSummary.js";
import type { LearningActionContext } from "../../../types/learner.js";
import type { ActionIntentLink } from "../../../utils/action-intent.js";
import { looksLikeSyntheticConceptLabel } from "../../../utils/concept-label.js";

/**
 * E5.1 — the confirmation surface for a practice-family recommendation.
 *
 * It answers "what / which course / why / how / what next" before anything is
 * generated, and it never hides a blocker behind a disabled button: a stale
 * card, a wrong-course session and an unfinished question each get their own
 * sentence and their own way out.
 */
export function PracticeActionPrep({
	intent,
	state,
	sessionCourseId,
	hasOpenQuestion,
	busy,
	actionError,
	nameValue,
	nameConfirmed,
	onNameChange,
	onNameConfirmedChange,
	onChooseCourse,
	onCreateSession,
	onStart,
	onCancel,
	courseOptions,
	verification = false,
}: {
	intent: ActionIntentLink;
	state: { loading: boolean; failed: boolean; serverMessage: string | null; data: LearningActionContext | null };
	/** The course the open conversation is bound to; `null` = unclassified. */
	sessionCourseId: string | null;
	hasOpenQuestion: boolean;
	busy: boolean;
	actionError: string | null;
	nameValue: string;
	nameConfirmed: boolean;
	onNameChange: (value: string) => void;
	onNameConfirmedChange: (value: boolean) => void;
	onChooseCourse: (courseId: string) => void;
	onCreateSession: () => void;
	onStart: () => void;
	onCancel: () => void;
	/** Courses that can accept a learning write right now (in progress only). */
	courseOptions: Array<{ course_id: string; title: string }>;
	/** A follow-up of a `learn` action: ordinary practice with a fixed goal. */
	verification?: boolean;
}) {
	const { t } = useTranslation();
	const data = state.data;
	const ok: ResolvedLearningAction | null = data?.status === "ok" ? data : null;
	const failed = data && data.status !== "ok" ? data : null;
	const courseId = ok?.course?.course_id ?? null;
	const sessionMatches = ok ? (courseId ? sessionCourseId === courseId : sessionCourseId === null) : false;
	const label = (ok?.concept.name ?? nameValue).trim();
	const labelUsable = Boolean(label)
		&& !looksLikeSyntheticConceptLabel(label)
		&& Boolean(ok?.concept.name_available || nameConfirmed);
	const canStart = Boolean(ok)
		&& sessionMatches
		&& !hasOpenQuestion
		&& labelUsable
		&& !busy;

	return (
		<section className="mla-card mla-review-prep" aria-labelledby="practice-action-title">
			<div className="mla-card-header">
				<h2 id="practice-action-title">{t("actionIntent.title")}</h2>
				<Badge tone="accent">{t("actionIntent.subtitle")}</Badge>
			</div>

			{state.loading ? (
				<p className="mla-small mla-muted mla-inline" style={{ margin: 0 }}>
					<Loader2 size={14} className="mla-spin" aria-hidden="true" />
					{t("actionIntent.loading")}
				</p>
			) : state.failed ? (
				<div className="mla-stack" style={{ gap: 8 }}>
					<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>
						{state.serverMessage ?? t("actionIntent.loadFailed")}
					</p>
					<Button onClick={onCancel}>{t("actionIntent.back")}</Button>
				</div>
			) : failed ? (
				<div className="mla-stack" style={{ gap: 8 }} role="alert">
					<strong>{t("actionIntent.staleTitle")}</strong>
					<p className="mla-small mla-muted" style={{ margin: 0 }}>
						{failed.message || t("actionIntent.staleBody")}
					</p>
					{failed.current ? (
						<p className="mla-small mla-muted" style={{ margin: 0 }}>
							{t("actionIntent.method")}：{t(`today.action.${failed.current.action}`)}
						</p>
					) : null}
					<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
						<Button onClick={onCancel}>{t("actionIntent.back")}</Button>
					</div>
				</div>
			) : ok ? (
				<div className="mla-stack" style={{ gap: 14 }}>
					<LearningActionSummary
						context={ok}
						showMisconceptions={verification}
						methodLabel={verification ? t("actionIntent.verificationMethod") : undefined}
					/>

					{!ok.concept.name_available ? (
						<div className="mla-stack" style={{ gap: 6 }}>
							<label className="mla-small" htmlFor="action-concept-name">{t("actionIntent.conceptConfirm")}</label>
							<input
								id="action-concept-name"
								className={inputCls}
								value={nameValue}
								maxLength={120}
								onChange={(event) => {
									onNameChange(event.target.value);
									onNameConfirmedChange(false);
								}}
							/>
							<label className="mla-small mla-inline" style={{ gap: 8, cursor: "pointer" }}>
								<input
									type="checkbox"
									checked={nameConfirmed}
									onChange={(event) => onNameConfirmedChange(event.target.checked)}
								/>
								{t("actionIntent.conceptConfirmed")}
							</label>
							{looksLikeSyntheticConceptLabel(nameValue) ? (
								<span className="mla-small" style={{ color: "var(--inno-danger)" }}>{t("actionIntent.syntheticName")}</span>
							) : null}
						</div>
					) : null}

					{ok.unclassified && !ok.course ? (
						<div className="mla-stack" style={{ gap: 6 }}>
							<label className="mla-small" htmlFor="action-course">{t("actionIntent.unclassifiedCoursePick")}</label>
							<select
								id="action-course"
								className={inputCls}
								value=""
								onChange={(event) => {
									if (event.target.value) onChooseCourse(event.target.value);
								}}
							>
								<option value="">{t("actionIntent.selectCourse")}</option>
								{courseOptions.map((course) => (
									<option key={course.course_id} value={course.course_id}>{course.title}</option>
								))}
							</select>
						</div>
					) : null}

					{ok.course && !sessionMatches ? (
						<EmptyState
							compact
							icon={Sparkles}
							title={t("actionIntent.sessionMismatchTitle")}
							description={t("actionIntent.sessionMismatchBody")}
							action={(
								<Button variant="primary" disabled={busy} onClick={onCreateSession}>
									{busy ? <Loader2 size={14} className="mla-spin" /> : null}
									{busy
										? t("actionIntent.creatingSession")
										: t("actionIntent.createSession", { title: ok.course.title })}
								</Button>
							)}
						/>
					) : null}

					{hasOpenQuestion ? (
						<EmptyState
							compact
							icon={Sparkles}
							title={t("actionIntent.existingQuestionTitle")}
							description={t("actionIntent.existingQuestionBody")}
						/>
					) : null}

					{actionError ? (
						<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>{actionError}</p>
					) : null}

					<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
						<Button variant="primary" disabled={!canStart} onClick={onStart}>
							{busy ? <Loader2 size={14} className="mla-spin" /> : <Sparkles size={14} />}
							{busy
							? t("actionIntent.preparing")
							: verification ? t("actionIntent.startVerification") : t("actionIntent.startPractice")}
						</Button>
						<Button onClick={onCancel}>{t("actionIntent.cancel")}</Button>
					</div>
				</div>
			) : null}
		</section>
	);
}
