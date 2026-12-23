import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	getMisconceptionEvidenceSummary,
	type MisconceptionEvidenceSummary,
} from "../../../api/learner.js";
import { learnerStore } from "../../../stores/learner-store.js";
import { useStoreSnapshot } from "../../hooks.js";
import type { PublicAttemptView } from "../../../api/learning.js";
import type { Misconception } from "../../../types/learner.js";

/**
 * E5.2-B3-P4 (feature E) — what recording this answer actually did.
 *
 * Only shown for a *completed* attempt that carried a diagnosis: before that,
 * nothing has been recorded, and for an ordinary question there is no
 * misconception state to explain. It states four things the learner would
 * otherwise have to infer:
 *
 *   1. what was recorded (one diagnosis row for the verified misconception);
 *   2. whether the record's status changed;
 *   3. the basis, from the server's fold (counted distinct items, or a proposal);
 *   4. why nothing changed, when nothing did — including the honest answer
 *      under the shipped `off` policy: automatic repair is not running.
 *
 * Identity comes from the *stored* record, not from the question: the practice
 * payload deliberately exposes no misconception id, so this component matches
 * the question's frozen verification description against the profile record
 * for the same concept. When the record's description has since been edited the
 * match fails, and the note says so instead of guessing.
 */

export interface RecordedEvidenceNoteProps {
	attempt: PublicAttemptView | undefined;
	/** The question's concept, and its frozen verification description. */
	conceptId?: string;
	verificationDescription?: string;
}

/** Same normalisation the server uses for identity comparison. */
function canonical(value: string | undefined): string {
	return (value ?? "").normalize("NFC").replace(/\s+/gu, " ").trim();
}

export function RecordedEvidenceNote({
	attempt,
	conceptId,
	verificationDescription,
}: RecordedEvidenceNoteProps) {
	const { t } = useTranslation();
	const profileState = useStoreSnapshot(learnerStore, () => ({
		profile: learnerStore.profile,
		version: learnerStore.profile?.version ?? null,
	}));
	const [summary, setSummary] = useState<{
		policy: "off" | "repairing" | "suggest" | "reactivate";
		item?: MisconceptionEvidenceSummary;
	} | null>(null);
	const [error, setError] = useState<string | null>(null);

	const completed = attempt?.stage === "completed";
	const hasDiagnosis = Boolean(attempt?.diagnosis) && attempt?.diagnosis?.verdict !== "not_assessed";

	const record: Misconception | undefined = useMemo(() => {
		if (!conceptId || !verificationDescription) return undefined;
		const wanted = canonical(verificationDescription);
		return (profileState.profile?.misconceptions ?? []).find((item) => (
			item.concept_id === conceptId && canonical(item.description) === wanted
		));
	}, [profileState.profile, conceptId, verificationDescription]);

	useEffect(() => {
		if (!completed || !hasDiagnosis || !record) return;
		let cancelled = false;
		setError(null);
		getMisconceptionEvidenceSummary()
			.then((result) => {
				if (cancelled) return;
				const item = result.items.find((entry) => (
					entry.misconception_id === record.misconception_id && entry.concept_id === record.concept_id
				));
				setSummary({ policy: result.policy, ...(item ? { item } : {}) });
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				const message = (err as { data?: { message?: unknown } } | undefined)?.data?.message;
				setError(typeof message === "string" && message ? message : t("practice.recordedEvidence.loadFailed"));
			});
		return () => { cancelled = true; };
		// The profile version is a dependency on purpose: recording bumps it, and
		// the note must re-read the stored status instead of keeping the one it
		// saw before this attempt was recorded.
	}, [completed, hasDiagnosis, record?.misconception_id, record?.concept_id, profileState.version, t]);

	if (!completed || !hasDiagnosis) return null;
	if (!record) {
		// The question verified a target that no longer matches a record (its
		// description was edited, or it was removed). Say what is known and
		// point at the profile rather than inventing a status.
		return (
			<section className="mla-practice-diagnosis" aria-label={t("practice.recordedEvidence.title")}>
				<div className="mla-practice-diagnosis-head">
					<strong className="mla-practice-diagnosis-title">{t("practice.recordedEvidence.title")}</strong>
				</div>
				<p className="mla-practice-diagnosis-text">{t("practice.recordedEvidence.recordGone")}</p>
			</section>
		);
	}
	if (error) {
		return (
			<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>{error}</p>
		);
	}
	if (!summary?.item) {
		return (
			<p className="mla-small mla-muted" style={{ margin: 0 }}>{t("practice.recordedEvidence.loading")}</p>
		);
	}

	const item = summary.item;
	const qualification = attempt?.evidence?.qualification;

	return (
		<section className="mla-practice-diagnosis" aria-label={t("practice.recordedEvidence.title")}>
			<div className="mla-practice-diagnosis-head">
				<strong className="mla-practice-diagnosis-title">{t("practice.recordedEvidence.title")}</strong>
			</div>
			<ul className="mla-practice-diagnosis-meta">
				<li>{t("practice.recordedEvidence.recorded", { description: record.description })}</li>
				<li>
					{qualification
						? t(`practice.recordedEvidence.qualification.${qualification}`)
						: t("practice.recordedEvidence.qualificationUnknown")}
				</li>
				<li>
					{t("practice.recordedEvidence.statusNow", {
						status: t(`profile.misconceptions.statusOptions.${item.status}`),
					})}
					{summary.policy === "off" ? ` ${t("practice.recordedEvidence.unchanged")}` : ""}
				</li>
				{summary.policy === "off" ? (
					<li>{t("practice.recordedEvidence.policyOff")}</li>
				) : item.proposed_resolved ? (
					<li>{t("practice.recordedEvidence.proposed")}</li>
				) : (
					<li>{t("practice.recordedEvidence.basis", { count: item.independent_item_count })}</li>
				)}
				<li>
					{/* A closed record's review adds evidence; it never asks for a repair. */}
					{item.status === "resolved" || item.status === "stale"
						? t("practice.recordedEvidence.nextReview")
						: item.proposed_resolved
							? t("practice.recordedEvidence.nextConfirm")
							: item.independent_item_count >= 2
								? t("practice.recordedEvidence.nextMore")
								: t("practice.recordedEvidence.nextPractice")}
				</li>
			</ul>
		</section>
	);
}
