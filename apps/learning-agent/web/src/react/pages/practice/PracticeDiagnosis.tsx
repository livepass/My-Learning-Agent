import { useTranslation } from "react-i18next";
import type { MisconceptionDiagnosisVerdict, PublicAttemptView, PublicMisconceptionDiagnosis } from "../../../api/learning.js";
import { Badge, type BadgeTone } from "../../ui/index.js";

/**
 * E5.2-B2-B1 / E5.2-B3-P4 — the misconception diagnosis, shown as its own
 * result next to the ordinary score.
 *
 * The two blocks answer different questions: the score says how good the answer
 * was, this says what the answer showed about one specific misconception. They
 * are never merged, and this block never repeats the score.
 *
 * P4 adds the two facts a learner needs to read the verdict correctly:
 *
 * - **what they did while answering** (hint used / answer revealed), which is
 *   what decides independence — not the score;
 * - **whether it counts as independent repair evidence**, taken from the
 *   server's own fold classification (`attempt.evidence`), never re-derived
 *   from `result`.
 *
 * The wording of the verdict is the server's (`learner_summary`): the model
 * never writes it, so nothing here can turn `insufficient_evidence` into "the
 * misconception is gone".
 */

const VERDICT_TONE: Record<MisconceptionDiagnosisVerdict, BadgeTone> = {
	correct_understanding: "success",
	misconception_present: "danger",
	partial_understanding: "warning",
	insufficient_evidence: "neutral",
	not_assessed: "neutral",
};

export function PracticeDiagnosis({
	diagnosis,
	attempt,
}: {
	diagnosis: PublicMisconceptionDiagnosis | null;
	/**
	 * The durable attempt view, for the exposure facts and the server's evidence
	 * classification. Absent before the attempt exists — the block then shows
	 * the verdict alone rather than guessing what the learner did.
	 */
	attempt?: PublicAttemptView;
}) {
	const { t } = useTranslation();
	// `not_assessed` means no standard applied; showing a badge for it would
	// imply a judgment that was never made.
	if (!diagnosis || diagnosis.verdict === "not_assessed") return null;

	const exposure = attempt?.exposure;
	const evidence = attempt?.evidence;
	// `not_assessed` never reaches here, so the remaining verdicts are all
	// judgments about this specific misconception.
	const showEvidenceLine = Boolean(evidence);

	return (
		<section className="mla-practice-diagnosis" aria-label={t("practice.diagnosis.title")}>
			<div className="mla-practice-diagnosis-head">
				<strong className="mla-practice-diagnosis-title">{t("practice.diagnosis.title")}</strong>
				<Badge tone={VERDICT_TONE[diagnosis.verdict]}>
					{t(`practice.diagnosis.verdict.${diagnosis.verdict}`)}
				</Badge>
			</div>
			<p className="mla-practice-diagnosis-text">{diagnosis.learner_summary}</p>
			{exposure || showEvidenceLine ? (
				<ul className="mla-practice-diagnosis-meta">
					{exposure ? (
						<li>
							{exposure.answer_revealed
								? t("practice.diagnosis.exposure.revealed")
								: exposure.hint_used
									? t("practice.diagnosis.exposure.hint")
									: t("practice.diagnosis.exposure.none")}
						</li>
					) : null}
					{showEvidenceLine && evidence ? (
						<li>
							{evidence.can_count_as_independent
								? t("practice.diagnosis.evidence.counts")
								: t(`practice.diagnosis.evidence.notCounts.${evidence.qualification}`)}
						</li>
					) : null}
				</ul>
			) : null}
			<p className="mla-small mla-muted" style={{ margin: 0 }}>
				{t("practice.diagnosis.scoreIndependent")}
			</p>
		</section>
	);
}
