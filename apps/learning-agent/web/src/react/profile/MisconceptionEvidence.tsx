import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import {
	getMisconceptionEvidence,
	type MisconceptionEvidenceQualification,
	type MisconceptionEvidenceView,
} from "../../api/learner.js";
import { Badge } from "../ui/index.js";
import { formatReviewDate } from "./knowledge-format.js";

/**
 * E5.2-B3-P4 — "查看相关证据": the rows behind one record's state.
 *
 * Everything shown comes from the server's fold (`qualification`, item keys,
 * verdicts). This component renders that classification and never re-derives
 * "did this answer count": a page-side rule would be the second state machine
 * B3-P3 removed.
 *
 * The read is lazy — opening the disclosure is what asks — so the profile list
 * costs one summary request, not one per row.
 */

const QUALIFICATION_TONE: Record<MisconceptionEvidenceQualification, "success" | "danger" | "warning" | "neutral"> = {
	independent_positive: "success",
	negative: "danger",
	guided_positive: "warning",
	exposure: "neutral",
	partial: "warning",
	insufficient: "neutral",
	conflicting: "warning",
	invalid: "neutral",
};

export function MisconceptionEvidence({
	misconceptionId,
	conceptId,
	open,
}: {
	misconceptionId: string;
	conceptId: string;
	/** The disclosure is open; the first open triggers the read. */
	open: boolean;
}) {
	const { t } = useTranslation();
	const [view, setView] = useState<MisconceptionEvidenceView | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [ticket, setTicket] = useState(0);

	useEffect(() => {
		if (!open) return;
		let cancelled = false;
		setLoading(true);
		setError(null);
		getMisconceptionEvidence(misconceptionId, conceptId)
			.then((result) => {
				if (cancelled) return;
				setView(result);
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				// A failed read says so; it never falls back to "no evidence".
				const message = (err as { data?: { message?: unknown } } | undefined)?.data?.message;
				setError(typeof message === "string" && message ? message : t("profile.misconceptions.evidence.loadFailed"));
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => { cancelled = true; };
	}, [open, misconceptionId, conceptId, ticket, t]);

	if (!open) return null;
	if (loading && !view) {
		return (
			<p className="mla-small mla-muted mla-inline" style={{ margin: 0 }}>
				<Loader2 size={14} className="mla-spin" aria-hidden="true" />
				{t("profile.misconceptions.evidence.loading")}
			</p>
		);
	}
	if (error) {
		return (
			<div className="mla-stack" style={{ gap: 6 }}>
				<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>{error}</p>
				<button
					type="button"
					className="mla-link-button mla-small"
					onClick={() => setTicket((value) => value + 1)}
				>
					{t("profile.misconceptions.evidence.retry")}
				</button>
			</div>
		);
	}
	if (!view) return null;

	return (
		<div className="mla-misconception-evidence">
			{view.integrity_error_seq !== undefined ? (
				<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>
					{t("profile.misconceptions.evidence.integrity", { seq: view.integrity_error_seq })}
				</p>
			) : null}
			<p className="mla-small mla-muted" style={{ margin: 0 }}>
				{t("profile.misconceptions.evidence.counted", { count: view.independent_item_count })}
				{view.last_evidence_at
					? ` · ${t("profile.misconceptions.evidence.lastEvidence", { date: formatReviewDate(view.last_evidence_at, "—") })}`
					: ""}
			</p>
			{view.policy === "off" ? (
				<p className="mla-small mla-muted" style={{ margin: 0 }}>
					{t("profile.misconceptions.evidence.policyOff")}
				</p>
			) : null}
			{view.rows.length === 0 ? (
				<p className="mla-small mla-muted" style={{ margin: 0 }}>
					{t("profile.misconceptions.evidence.empty")}
				</p>
			) : (
				<ul className="mla-list mla-misconception-evidence-list">
					{[...view.rows].reverse().map((row) => (
						<li key={row.event_id}>
							<div className="mla-stack" style={{ gap: 2 }}>
								<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
									<Badge tone={QUALIFICATION_TONE[row.qualification]}>
										{t(`profile.misconceptions.evidence.qualification.${row.qualification}`)}
									</Badge>
									<span className="mla-small mla-muted">
										{formatReviewDate(row.occurred_at, "—")}
									</span>
								</div>
								<span className="mla-small mla-muted">
									{t("profile.misconceptions.evidence.verdictLine", {
										verdict: t(`practice.diagnosis.verdict.${row.verdict}`),
									})}
									{row.hint_known
										? row.answer_revealed
											? ` · ${t("profile.misconceptions.evidence.exposureRevealed")}`
											: row.hint_level > 0
												? ` · ${t("profile.misconceptions.evidence.exposureHint")}`
												: ""
										: ` · ${t("profile.misconceptions.evidence.exposureUnknown")}`}
								</span>
								{row.item_key === null ? (
									<span className="mla-small mla-muted">
										{t("profile.misconceptions.evidence.noItemKey")}
									</span>
								) : null}
							</div>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
