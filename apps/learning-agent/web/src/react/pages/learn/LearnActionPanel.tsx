import { useTranslation } from "react-i18next";
import { Loader2, Sparkles } from "lucide-react";
import { Badge, Button, inputCls } from "../../ui/index.js";
import { LearningActionSummary, type ResolvedLearningAction } from "../../learning/LearningActionSummary.js";
import type { LearningActionContext } from "../../../types/learner.js";
import type { ActionIntentLink } from "../../../utils/action-intent.js";
import { looksLikeSyntheticConceptLabel } from "../../../utils/concept-label.js";

/**
 * E5.1 — the confirmation surface for a `learn` recommendation.
 *
 * Clicking a recommendation only opens this card. The card starts the course
 * conversation and the first teaching turn; those are two explicit writes
 * (`learning/start`, then the chat turn), so nothing happens on entry and
 * cancelling leaves no session, no question and no evidence.
 */
export function LearnActionPanel({
	intent,
	state,
	busy,
	actionError,
	nameValue,
	nameConfirmed,
	onNameChange,
	onNameConfirmedChange,
	onChooseCourse,
	onSelectMisconception,
	onStart,
	onCancel,
	courseOptions,
}: {
	intent: ActionIntentLink;
	state: { loading: boolean; failed: boolean; serverMessage: string | null; data: LearningActionContext | null };
	busy: boolean;
	actionError: string | null;
	nameValue: string;
	nameConfirmed: boolean;
	onNameChange: (value: string) => void;
	onNameConfirmedChange: (value: boolean) => void;
	onChooseCourse: (courseId: string) => void;
	/** E5.2-B1: choose one recorded misconception as the repair candidate. */
	onSelectMisconception?: (misconceptionId: string) => void;
	onStart: () => void;
	onCancel: () => void;
	courseOptions: Array<{ course_id: string; title: string }>;
}) {
	const { t } = useTranslation();
	const data = state.data;
	const ok: ResolvedLearningAction | null = data?.status === "ok" ? data : null;
	const failed = data && data.status !== "ok" ? data : null;
	const label = (ok?.concept.name ?? nameValue).trim();
	const labelUsable = Boolean(label)
		&& !looksLikeSyntheticConceptLabel(label)
		&& Boolean(ok?.concept.name_available || nameConfirmed);
	// AI teaching needs a course conversation (the workbench refuses Web turns
	// in an unclassified session), so an unclassified concept must be placed in
	// a course the learner explicitly picks.
	const canStart = Boolean(ok?.course) && labelUsable && !busy;

	return (
		<section className="mla-card mla-review-prep" aria-labelledby="learn-action-title">
			<div className="mla-card-header">
				<h2 id="learn-action-title">{t("actionIntent.title")}</h2>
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
					<p className="mla-small mla-muted" style={{ margin: 0 }}>{failed.message || t("actionIntent.staleBody")}</p>
					<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
						<Button onClick={onCancel}>{t("actionIntent.back")}</Button>
					</div>
				</div>
			) : ok ? (
				<div className="mla-stack" style={{ gap: 14 }}>
					<LearningActionSummary
						context={ok}
						showMisconceptions
						{...(onSelectMisconception ? { onSelectMisconception } : {})}
						{...(intent.misconceptionId ? { selectedMisconceptionId: intent.misconceptionId } : {})}
					/>

					{!ok.concept.name_available ? (
						<div className="mla-stack" style={{ gap: 6 }}>
							<label className="mla-small" htmlFor="learn-action-concept">{t("actionIntent.conceptConfirm")}</label>
							<input
								id="learn-action-concept"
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
							<label className="mla-small" htmlFor="learn-action-course">{t("actionIntent.unclassifiedCoursePick")}</label>
							<select
								id="learn-action-course"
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

					{actionError ? (
						<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>{actionError}</p>
					) : null}

					<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
						<Button variant="primary" disabled={!canStart} onClick={onStart}>
							{busy ? <Loader2 size={14} className="mla-spin" /> : <Sparkles size={14} />}
							{busy ? t("actionIntent.preparing") : t("actionIntent.startLearn")}
						</Button>
						<Button onClick={onCancel}>{t("actionIntent.cancel")}</Button>
					</div>
				</div>
			) : null}
		</section>
	);
}
