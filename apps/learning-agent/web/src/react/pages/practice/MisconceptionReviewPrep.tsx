import { useTranslation } from "react-i18next";
import { Loader2, RotateCcw, Sparkles } from "lucide-react";
import { Badge, Button, Select, SelectContent, SelectOption, SelectTrigger, SelectValue } from "../../ui/index.js";
import { formatReviewDate } from "../../profile/knowledge-format.js";
import type { MisconceptionReviewState } from "./useMisconceptionReview.js";

/**
 * E5.2-B3-P4 (feature D) — the review preparation screen.
 *
 * The screen is explicit about what has and has not happened:
 *
 *   - the record's state is read from the server, and a record that is no
 *     longer closed is shown as such instead of being reviewable;
 *   - the course is the one the profile attributes to the concept; another
 *     course is a refusal the learner can see, not a silent retarget;
 *   - the conversation is chosen or created here, and only a session bound to
 *     that course is offered;
 *   - the target is the server's object. Until it exists, nothing claims to be
 *     a review; when it does, its description is shown verbatim.
 *
 * There is no fallback to ordinary practice on this screen: if the record is
 * not reviewable the learner is told why and given the way back.
 */
export function MisconceptionReviewPrep({
	state,
	onCancel,
	onGenerate,
	generating,
}: {
	state: MisconceptionReviewState;
	onCancel: () => void;
	onGenerate: () => void;
	generating: boolean;
}) {
	const { t } = useTranslation();
	const record = state.record;
	const closed = record?.status === "resolved" || record?.status === "stale";
	const canRequest = Boolean(record) && closed && Boolean(state.courseId) && Boolean(state.sessionId) && !state.busy;

	return (
		<div className="mla-practice mla-review-prep">
			<section className="mla-card" aria-labelledby="misconception-review-prepare">
				<div className="mla-card-header">
					<h2 id="misconception-review-prepare">{t("practice.misconceptionReview.title")}</h2>
					<Badge tone="accent">{t("practice.misconceptionReview.badge")}</Badge>
				</div>

				<div className="mla-stack" style={{ gap: 14 }}>
					{/* What is being reviewed, from the server's own record. */}
					<div className="mla-stack" style={{ gap: 6 }}>
						<span className="mla-small mla-muted">{t("practice.misconceptionReview.target")}</span>
						{state.recordLoading ? (
							<span className="mla-small mla-muted mla-inline">
								<Loader2 size={14} className="mla-spin" aria-hidden="true" />
								{t("practice.misconceptionReview.reading")}
							</span>
						) : state.recordError ? (
							<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>
								{state.recordError}
							</p>
						) : record ? (
							<>
								<strong className="mla-review-concept">{record.description}</strong>
								<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
									<Badge tone={closed ? "success" : "warning"}>
										{t(`profile.misconceptions.statusOptions.${record.status}`)}
									</Badge>
									<span className="mla-small mla-muted">
										{record.last_evidence_at
											? t("profile.misconceptions.evidence.lastEvidence", {
												date: formatReviewDate(record.last_evidence_at, "—"),
											})
											: t("profile.misconceptions.noEvidence")}
									</span>
								</div>
								{!closed ? (
									<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>
										{t("practice.misconceptionReview.notClosed")}
									</p>
								) : (
									<p className="mla-small mla-muted" style={{ margin: 0 }}>
										{t("practice.misconceptionReview.closedHint")}
									</p>
								)}
							</>
						) : null}
					</div>

					{/* The course, as the profile attributes it. */}
					<div className="mla-stack" style={{ gap: 4 }}>
						<span className="mla-small mla-muted">{t("actionIntent.course")}</span>
						<strong>{state.courseTitle ?? t("practice.misconceptionReview.courseMissing")}</strong>
						{!state.courseId ? (
							<p className="mla-small mla-muted" style={{ margin: 0 }}>
								{t("practice.misconceptionReview.courseMissingHint")}
							</p>
						) : null}
					</div>

					{/* The conversation: existing bindings only, or one created here. */}
					<div className="mla-stack" style={{ gap: 6 }}>
						<span className="mla-small mla-muted">{t("practice.misconceptionReview.session")}</span>
						{state.sessionsLoading ? (
							<span className="mla-small mla-muted mla-inline">
								<Loader2 size={14} className="mla-spin" aria-hidden="true" />
								{t("practice.misconceptionReview.sessionsLoading")}
							</span>
						) : (
							<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
								{state.sessions.length > 0 ? (
									<Select
										value={state.sessionId ?? ""}
										onValueChange={(value) => state.chooseSession(value)}
									>
										<SelectTrigger className="w-full min-h-9 text-sm" aria-label={t("practice.misconceptionReview.session")}>
											<SelectValue placeholder={t("practice.misconceptionReview.chooseSession")} />
										</SelectTrigger>
										<SelectContent>
											{state.sessions.map((session) => (
												<SelectOption key={session.id} value={session.id} label={session.name} />
											))}
										</SelectContent>
									</Select>
								) : (
									<span className="mla-small mla-muted">{t("practice.misconceptionReview.noSessions")}</span>
								)}
								<Button
									size="xs"
									disabled={!state.courseId || state.busy}
									onClick={() => void state.createSession()}
								>
									{t("practice.misconceptionReview.createSession")}
								</Button>
							</div>
						)}
					</div>

					{state.error ? (
						<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>
							{state.error}
						</p>
					) : null}

					{/* Step 1: the server builds the target. Nothing else is generated. */}
					{!state.offer ? (
						<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
							<Button
								variant="primary"
								disabled={!canRequest}
								onClick={() => void state.requestTarget()}
							>
								{state.busy ? <Loader2 size={14} className="mla-spin" /> : <RotateCcw size={14} />}
								{state.busy ? t("practice.misconceptionReview.requesting") : t("practice.misconceptionReview.request")}
							</Button>
							<Button onClick={onCancel}>{t("practice.misconceptionReview.cancel")}</Button>
						</div>
					) : (
						<>
							{/* Step 2: the target the server confirmed, verbatim. */}
							<div className="mla-stack" style={{ gap: 6 }}>
								<span className="mla-small mla-muted">{t("practice.misconceptionReview.confirmedTarget")}</span>
								<p className="mla-text" style={{ margin: 0 }}>{state.offer.description}</p>
								<span className="mla-small mla-muted">
									{t("practice.misconceptionReview.confirmedHint")}
								</span>
							</div>
							<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
								<Button variant="primary" disabled={generating} onClick={onGenerate}>
									{generating ? <Loader2 size={14} className="mla-spin" /> : <Sparkles size={14} />}
									{generating ? t("practice.misconceptionReview.generating") : t("practice.misconceptionReview.generate")}
								</Button>
								<Button variant="ghost" disabled={generating} onClick={state.clearTarget}>
									{t("practice.misconceptionReview.changeTarget")}
								</Button>
								<Button disabled={generating} onClick={onCancel}>
									{t("practice.misconceptionReview.cancel")}
								</Button>
							</div>
						</>
					)}

					<details className="mla-review-notes">
						<summary>{t("practice.misconceptionReview.notesAria")}</summary>
						<div className="mla-review-notes-body">
							<div className="mla-stack" style={{ gap: 4 }}>
								<h3>{t("practice.misconceptionReview.howTitle")}</h3>
								<p className="mla-small mla-muted" style={{ margin: 0 }}>
									{t("practice.misconceptionReview.howBody")}
								</p>
							</div>
							<div className="mla-stack" style={{ gap: 4 }}>
								<h3>{t("practice.misconceptionReview.notAutomaticTitle")}</h3>
								<p className="mla-small mla-muted" style={{ margin: 0 }}>
									{t("practice.misconceptionReview.notAutomaticBody")}
								</p>
							</div>
						</div>
					</details>
				</div>
			</section>
		</div>
	);
}
