import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Badge, Button } from "../ui/index.js";
import { recommendationReasonText } from "../pages/recommendation-copy.js";
import type { LearningActionContext } from "../../types/learner.js";

/**
 * E5.1 — shared display of a confirmed action intent.
 *
 * Both the learn entry and the practice entry must answer the same five
 * questions (what, which course, why, how, what next), so the copy lives here
 * once. It renders only what the server returned: no course or concept name is
 * taken from the URL or from the recommendation card that was clicked.
 */

export type ResolvedLearningAction = Extract<LearningActionContext, { status: "ok" }>;

const ACTION_LABEL_KEY: Record<ResolvedLearningAction["recommendation"]["action"], string> = {
	learn: "today.action.learn",
	review: "today.action.review",
	practice: "today.action.practice",
	diagnose: "today.action.diagnose",
	transfer: "today.action.transfer",
};

const KIND_LABEL_KEY: Record<NonNullable<ResolvedLearningAction["recommendation"]["suggested_kind"]>, string> = {
	free_recall: "today.kind.free_recall",
	application: "today.kind.application",
	transfer: "today.kind.transfer",
};

function courseLine(t: TFunction, context: ResolvedLearningAction): string {
	if (context.course) {
		return context.unclassified
			? t("actionIntent.courseUnclassified")
			: context.course.title;
	}
	return t("actionIntent.courseUnclassified");
}

export function LearningActionSummary({
	context,
	showMisconceptions = false,
	methodLabel,
	onSelectMisconception,
	selectedMisconceptionId,
}: {
	context: ResolvedLearningAction;
	/** The learn entry shows the recorded misconceptions it will teach against. */
	showMisconceptions?: boolean;
	/** Verification practice follows a `learn` action; it is not a new rule. */
	methodLabel?: string;
	/**
	 * E5.2-B1: choosing one recorded misconception turns the teaching turn into
	 * a targeted repair. The id is only a candidate; the server decides whether
	 * it becomes a formal target.
	 */
	onSelectMisconception?: (misconceptionId: string) => void;
	selectedMisconceptionId?: string;
}) {
	const { t } = useTranslation();
	const recommendation = context.recommendation;
	return (
		<div className="mla-stack" style={{ gap: 10 }}>
			<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
				<strong className="mla-review-concept">{context.concept.name ?? t("actionIntent.conceptPending")}</strong>
				<Badge tone="accent">{methodLabel ?? t(ACTION_LABEL_KEY[recommendation.action])}</Badge>
				<Badge>{courseLine(t, context)}</Badge>
				{recommendation.suggested_kind ? (
					<Badge>
						{t("today.recommendations.suggestedKind", { kind: t(KIND_LABEL_KEY[recommendation.suggested_kind]) })}
					</Badge>
				) : null}
			</div>

			<div className="mla-stack" style={{ gap: 2 }}>
				<span className="mla-small mla-muted">{t("actionIntent.reason")}</span>
				<p className="mla-text" style={{ margin: 0 }}>{recommendationReasonText(t, recommendation)}</p>
			</div>

			{context.repair_target ? (
				<div className="mla-stack" style={{ gap: 2 }}>
					<span className="mla-small mla-muted">{t("actionIntent.repairTargetLabel")}</span>
					<p className="mla-text" style={{ margin: 0 }}>{context.repair_target.description}</p>
				</div>
			) : context.repair_target_refusal ? (
				<p className="mla-small mla-muted" style={{ margin: 0 }}>
					{t("actionIntent.repairUnavailable", { reason: context.repair_target_refusal.message })}
				</p>
			) : null}

			<span className="mla-small mla-muted">
				{t("actionIntent.evidenceCount", { count: recommendation.evidence_basis.evidence_count })}
				{recommendation.evidence_basis.exposure_only ? ` · ${t("today.basis.exposureOnly")}` : ""}
				{recommendation.evidence_basis.provenance_limited ? ` · ${t("today.basis.provenanceLimited")}` : ""}
			</span>

			{showMisconceptions ? (
				<div className="mla-stack" style={{ gap: 4 }}>
					<span className="mla-small mla-muted">{t("actionIntent.misconceptions")}</span>
					{context.misconceptions.length > 0 ? (
						<ul className="mla-list">
							{context.misconceptions.map((item) => {
								const selected = item.misconception_id === selectedMisconceptionId;
								return (
									<li key={item.misconception_id}>
										<span>{item.description}</span>
										{onSelectMisconception ? (
											<Button
												size="xs"
												variant={selected ? "primary" : undefined}
												onClick={() => onSelectMisconception(item.misconception_id)}
											>
												{selected ? t("actionIntent.repairSelected") : t("actionIntent.repairThis")}
											</Button>
										) : null}
									</li>
								);
							})}
						</ul>
					) : (
						<p className="mla-small mla-muted" style={{ margin: 0 }}>{t("actionIntent.noMisconceptions")}</p>
					)}
				</div>
			) : null}

			{context.unclassified ? (
				<p className="mla-small mla-muted" style={{ margin: 0 }}>
					{t("actionIntent.courseUnclassifiedHint")}
				</p>
			) : null}
		</div>
	);
}
