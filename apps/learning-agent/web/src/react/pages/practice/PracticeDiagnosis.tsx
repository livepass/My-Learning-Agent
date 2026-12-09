import { useTranslation } from "react-i18next";
import type { MisconceptionDiagnosisVerdict, PublicMisconceptionDiagnosis } from "../../../api/learning.js";
import { Badge, type BadgeTone } from "../../ui/index.js";

/**
 * E5.2-B2-B1 — the misconception diagnosis, shown as its own result next to the
 * ordinary score.
 *
 * The two blocks answer different questions: the score says how good the answer
 * was, this says what the answer showed about one specific misconception. They
 * are never merged, and this block never repeats the score.
 *
 * The wording is the server's (`learner_summary`) — the model never writes the
 * verdict, so nothing here can turn `insufficient_evidence` into "the
 * misconception is gone".
 */

const VERDICT_TONE: Record<MisconceptionDiagnosisVerdict, BadgeTone> = {
	correct_understanding: "success",
	misconception_present: "danger",
	partial_understanding: "warning",
	insufficient_evidence: "neutral",
	not_assessed: "neutral",
};

export function PracticeDiagnosis({ diagnosis }: { diagnosis: PublicMisconceptionDiagnosis | null }) {
	const { t } = useTranslation();
	// `not_assessed` means no standard applied; showing a badge for it would
	// imply a judgment that was never made.
	if (!diagnosis || diagnosis.verdict === "not_assessed") return null;

	return (
		<section className="mla-practice-diagnosis" aria-label={t("practice.diagnosis.title")}>
			<div className="mla-practice-diagnosis-head">
				<strong className="mla-practice-diagnosis-title">{t("practice.diagnosis.title")}</strong>
				<Badge tone={VERDICT_TONE[diagnosis.verdict]}>
					{t(`practice.diagnosis.verdict.${diagnosis.verdict}`)}
				</Badge>
			</div>
			<p className="mla-practice-diagnosis-text">{diagnosis.learner_summary}</p>
		</section>
	);
}
