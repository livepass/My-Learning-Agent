import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, TriangleAlert } from "lucide-react";
import type { Misconception, MisconceptionStatus } from "../../types/learner.js";
import type { MisconceptionEvidenceSummary } from "../../api/learner.js";
import { learnerStore } from "../../stores/learner-store.js";
import { Badge, Button, Switch, Select, SelectContent, SelectOption, SelectTrigger, SelectValue, Textarea } from "../ui/index.js";
import { formatReviewDate } from "./knowledge-format.js";
import { MisconceptionEvidence } from "./MisconceptionEvidence.js";
import {
	MISCONCEPTION_STATUS_ORDER,
	canConfirmClosure,
	canContinueRepair,
	canRequestReview,
	misconceptionStatusTone,
	statusExplanationKey,
	type MisconceptionFacts,
} from "./misconception-copy.js";

/**
 * E5.2-B3-P4 — one misconception, as the learner sees it.
 *
 * The card answers the seven questions the feature is about (course, concept,
 * description, status, last evidence, counted independent items, newest
 * verdict, what can be done) and separates two actions that used to be one
 * dropdown:
 *
 *   - 「确认已修复」 posts to the confirmation endpoint, which re-checks the
 *     server's own proposal. It is not a status edit;
 *   - 「复核这条误区」 navigates to the review entry for a closed record.
 *
 * The generic status select stays, because a human may correct the record by
 * hand — but it says so, and it is never the path the closure prompt uses.
 */

export interface MisconceptionCardProps {
	item: Misconception;
	/** The server's summary for this record, or `undefined` while it is missing. */
	summary?: MisconceptionEvidenceSummary;
	/** The server's policy for this data directory. */
	policy?: "off" | "repairing" | "suggest" | "reactivate";
	/** Course title for the record's concept, when the page knows it. */
	courseTitle?: string;
	/** Trusted concept name from the profile's knowledge state, if any. */
	conceptName?: string;
	/** Whether the evidence read failed; the card then says so instead of "0". */
	summaryUnavailable: boolean;
	onRequestReview: (item: Misconception) => void;
	/** 「继续练习」: the closure prompt's fourth action. */
	onContinuePractice: (item: Misconception) => void;
	/**
	 * E5.2-B3-P4-R2 (P01) — 「继续针对性验证」.
	 *
	 * The click asks the server where this repair can still be continued; the
	 * card never decides that itself. Absent means the page cannot offer the
	 * action, so the card must not draw a button that leads nowhere.
	 */
	onContinueRepair?: (item: Misconception, allowModel: boolean) => void;
	/** True while this card's continuation query is in flight. */
	continueRepairBusy?: boolean;
	/** The server's reason the continuation cannot start, shown in place. */
	continueRepairMessage?: string;
}

export function MisconceptionCard({
	item,
	summary,
	policy,
	courseTitle,
	conceptName,
	summaryUnavailable,
	onRequestReview,
	onContinuePractice,
	onContinueRepair,
	continueRepairBusy = false,
	continueRepairMessage,
}: MisconceptionCardProps) {
	const { t } = useTranslation();
	const evidenceId = useId();
	const [allowModel, setAllowModel] = useState(false);
	useEffect(() => { setAllowModel(false); }, [item.misconception_id, item.concept_id, item.status]);
	const [evidenceOpen, setEvidenceOpen] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const [confirmError, setConfirmError] = useState<string | null>(null);
	const [editing, setEditing] = useState(false);
	/**
	 * E5.2-B3-P4-R1 (F03) — 「暂不确认」 collapses *this* proposal on *this* page.
	 *
	 * Local UI state only: nothing is written, the proposal stays alive on the
	 * server, and the learner can bring the prompt back. It deliberately does not
	 * open the manual editor — declining to confirm is not a request to edit the
	 * record by hand.
	 *
	 * Keyed by the proposal id, so a newer proposal (a new repair cycle) is shown
	 * again without the learner having to undo this dismissal.
	 */
	const [dismissedProposalId, setDismissedProposalId] = useState<string | null>(null);

	const proposalId = summary?.proposal_id;
	const proposalDismissed = Boolean(proposalId) && dismissedProposalId === proposalId;
	const facts: MisconceptionFacts = {
		status: item.status,
		independentItemCount: summary?.independent_item_count ?? 0,
		...(summary?.last_evidence_at ? { lastEvidenceAt: summary.last_evidence_at } : {}),
		proposedResolved: summary?.proposed_resolved === true,
		...(proposalId ? { proposalId } : {}),
		integrityBlocked: summary?.integrity_error_seq !== undefined,
		manualStatus: summary?.manual_status === true || Boolean(item.manual?.status),
		...(policy ? { policy } : {}),
		// F04: only a summary that exists *and* belongs to this record may drive
		// the continuation entry. The section already keys by both ids, so this
		// also covers a summary handed in by a caller that forgot to.
		evidenceKnown: Boolean(
			summary
			&& summary.misconception_id === item.misconception_id
			&& summary.concept_id === item.concept_id,
		),
	};

	/**
	 * The closure the card offers is the server's, and the click re-validates it.
	 *
	 * A refusal is shown verbatim: it means the evidence moved, and the page has
	 * already re-read the record by the time the message renders.
	 */
	const confirmClosure = async () => {
		if (!canConfirmClosure(facts) || confirming || !proposalId) return;
		setConfirming(true);
		setConfirmError(null);
		try {
			const result = await learnerStore.confirmMisconceptionClosure(item.misconception_id, {
				concept_id: item.concept_id,
				description: item.description,
				// F01: the identity of the proposal this page showed. The server
				// recomputes it and refuses a mismatch, so a page left open across a
				// repair cycle cannot close the record on evidence it never displayed.
				proposal_id: proposalId,
			});
			if (!result.ok) setConfirmError(result.message);
		} finally {
			setConfirming(false);
		}
	};

	const showClosure = canConfirmClosure(facts) && !proposalDismissed;
	/**
	 * E5.2-B3-P4-R2 (P01) — the continuation entry.
	 *
	 * Only drawn when the page actually wired a handler: a button that cannot
	 * ask the server anything must not exist. `canContinueRepair` already keeps
	 * the window narrow (live record, one counted item, no proposal, no freeze).
	 */
	const showContinue = canContinueRepair(facts) && Boolean(onContinueRepair);

	return (
		<div className="mla-misconception-card">
			<div className="mla-misconception-card-head">
				<TriangleAlert size={14} className="shrink-0" aria-hidden="true" />
				<span className="mla-misconception-description">{item.description}</span>
				<Badge tone={misconceptionStatusTone(item.status)}>
					{t(`profile.misconceptions.statusOptions.${item.status}`)}
				</Badge>
			</div>

			<dl className="mla-misconception-facts">
				<div>
					<dt>{t("profile.misconceptions.course")}</dt>
					<dd>{courseTitle ?? t("profile.misconceptions.courseUnknown")}</dd>
				</div>
				<div>
					<dt>{t("profile.misconceptions.concept")}</dt>
					<dd>{conceptName ?? t("profile.misconceptions.conceptUnknown")}</dd>
				</div>
				<div>
					<dt>{t("profile.misconceptions.lastEvidence")}</dt>
					<dd>
						{summaryUnavailable
							? t("profile.misconceptions.unknown")
							: facts.lastEvidenceAt
								? formatReviewDate(facts.lastEvidenceAt, "—")
								: t("profile.misconceptions.noEvidence")}
					</dd>
				</div>
				<div>
					<dt>{t("profile.misconceptions.independentItems")}</dt>
					<dd>
						{summaryUnavailable
							? t("profile.misconceptions.unknown")
							: t("profile.misconceptions.independentItemsValue", { count: facts.independentItemCount })}
					</dd>
				</div>
				<div>
					<dt>{t("profile.misconceptions.lastDiagnosis")}</dt>
					<dd>
						{summaryUnavailable
							? t("profile.misconceptions.unknown")
							: summary?.last_verdict
								? t(`practice.diagnosis.verdict.${summary.last_verdict}`)
								: t("profile.misconceptions.noDiagnosis")}
					</dd>
				</div>
			</dl>

			{/*
			 * The closure box below already states the proposal in full; repeating
			 * the same sentence above it made the card read as two claims.
			 *
			 * Once the learner chooses 「暂不确认」 the box collapses, so the status
			 * line returns: the card must still say what the record is now.
			 */}
			{showClosure ? null : (
				<p className="mla-misconception-explain">{t(statusExplanationKey(facts))}</p>
			)}
			{facts.integrityBlocked && summary?.integrity_error_seq !== undefined ? (
				<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>
					{t("profile.misconceptions.evidence.integrity", { seq: summary.integrity_error_seq })}
				</p>
			) : null}

			{/*
			 * E5.2-B3-P4-R2 (P01) — the second formal verification is unreachable
			 * from the teaching entry once the record is `repairing`: the concept's
			 * recommendation moved to `practice`, so `learn` refuses it. This is the
			 * product's only remaining entry, and the click asks the server where
			 * the original invitation still lives.
			 */}
			{showContinue ? (
				<section className="mla-misconception-continuation" aria-labelledby={`${evidenceId}-continuation`}>
					<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
						<Badge tone="warning">{t("profile.misconceptions.statusOptions.repairing")}</Badge>
						<span className="mla-small mla-muted">
							{t("profile.misconceptions.continuation.progress", {
								done: facts.independentItemCount,
								total: 2,
							})}
						</span>
					</div>
					<p id={`${evidenceId}-continuation`} className="mla-small" style={{ margin: 0 }}>
						{t("profile.misconceptions.continuation.need")}
					</p>
					<div className="mla-inline mla-small">
						<Switch checked={allowModel} disabled={continueRepairBusy}
							aria-label={t("practice.generator.allowFallback")} onChange={setAllowModel} />
						{t("practice.generator.allowFallback")}
					</div>
					<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
						<Button
							variant="primary"
							size="xs"
							disabled={continueRepairBusy}
							onClick={() => onContinueRepair?.(item, allowModel)}
						>
							{continueRepairBusy
								? t("profile.misconceptions.continuation.checking")
								: t("profile.misconceptions.continuation.action")}
						</Button>
					</div>
					{continueRepairMessage ? (
						<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>
							{continueRepairMessage}
						</p>
					) : null}
				</section>
			) : null}

			{showClosure ? (
				<section className="mla-misconception-closure" aria-labelledby={`${evidenceId}-closure`}>
					<p id={`${evidenceId}-closure`} className="mla-misconception-closure-text">
						{t("profile.misconceptions.closure.prompt")}
					</p>
					<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
						<Button
							variant="primary"
							size="xs"
							disabled={confirming}
							onClick={() => void confirmClosure()}
						>
							{confirming ? t("common.saving") : t("profile.misconceptions.closure.confirm")}
						</Button>
						<Button size="xs" onClick={() => setEvidenceOpen(true)}>
							{t("profile.misconceptions.closure.viewEvidence")}
						</Button>
						<Button size="xs" variant="ghost" onClick={() => onContinuePractice(item)}>
							{t("profile.misconceptions.closure.continuePractice")}
						</Button>
						{/*
						 * F03: declining is not editing. The prompt collapses on this page,
						 * nothing is written, and the proposal stays alive on the server.
						 */}
						<Button
							size="xs"
							variant="ghost"
							onClick={() => setDismissedProposalId(proposalId ?? null)}
						>
							{t("profile.misconceptions.closure.notNow")}
						</Button>
					</div>
					{confirmError ? (
						<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>
							{confirmError}
						</p>
					) : null}
				</section>
			) : null}

			{/* A dismissed prompt can be brought back while the proposal still exists. */}
			{canConfirmClosure(facts) && proposalDismissed ? (
				<p className="mla-small mla-muted mla-inline" style={{ margin: 0, gap: 6, flexWrap: "wrap" }}>
					{t("profile.misconceptions.closure.dismissed")}
					<button
						type="button"
						className="mla-link-button mla-small"
						onClick={() => setDismissedProposalId(null)}
					>
						{t("profile.misconceptions.closure.reopen")}
					</button>
				</p>
			) : null}

			<div className="mla-inline" style={{ gap: 8, flexWrap: "wrap" }}>
				<button
					type="button"
					className="mla-link-button mla-small mla-inline"
					style={{ gap: 4 }}
					aria-expanded={evidenceOpen}
					onClick={() => setEvidenceOpen((open) => !open)}
				>
					<ChevronDown
						size={13}
						style={{ transform: evidenceOpen ? "rotate(180deg)" : undefined }}
						aria-hidden="true"
					/>
					{evidenceOpen ? t("profile.misconceptions.evidence.hide") : t("profile.misconceptions.evidence.show")}
				</button>
				{canRequestReview(item.status) ? (
					<Button size="xs" onClick={() => onRequestReview(item)}>
						{t("profile.misconceptions.review")}
					</Button>
				) : null}
				<Button size="xs" variant="ghost" onClick={() => setEditing((open) => !open)}>
					{editing ? t("common.cancel") : t("profile.misconceptions.edit")}
				</Button>
			</div>

			<MisconceptionEvidence
				misconceptionId={item.misconception_id}
				conceptId={item.concept_id}
				open={evidenceOpen}
			/>

			{editing ? (
				<MisconceptionEditor item={item} onDone={() => setEditing(false)} />
			) : null}
		</div>
	);
}

/**
 * The manual editor, unchanged in meaning from the pre-P4 row.
 *
 * It keeps the generic status select because a human may correct a record by
 * hand; what it no longer does is *offer* "resolved" as the way to confirm a
 * repair. The closure prompt above is the path for that, and it is checked by
 * the server.
 */
function MisconceptionEditor({ item, onDone }: { item: Misconception; onDone: () => void }) {
	const { t } = useTranslation();
	const [draft, setDraft] = useState({ status: item.status, severity: item.severity, repair: item.repair_strategy });
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		setDraft({ status: item.status, severity: item.severity, repair: item.repair_strategy });
	}, [item.status, item.severity, item.repair_strategy]);

	const save = async () => {
		setSaving(true);
		setError(null);
		try {
			await learnerStore.patchMisconception(item.misconception_id, {
				status: draft.status,
				severity: draft.severity,
				repair_strategy: draft.repair,
			});
			onDone();
		} catch (err) {
			setError(err instanceof Error ? err.message : t("profile.misconceptions.saveFailed"));
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="mla-misconception-editor">
			<p className="mla-small mla-muted" style={{ margin: 0 }}>
				{t("profile.misconceptions.manualNotice")}
			</p>
			<div className="mla-misconception-editor-grid">
				<label className="block text-xs">
					<span className="mb-0.5 block text-[var(--inno-text-subtle)]">{t("profile.misconceptions.status")}</span>
					<Select
						value={draft.status}
						onValueChange={(status) => setDraft({ ...draft, status: status as MisconceptionStatus })}
					>
						<SelectTrigger className="w-full min-h-9 text-sm"><SelectValue /></SelectTrigger>
						<SelectContent>
							{MISCONCEPTION_STATUS_ORDER.map((status) => (
								<SelectOption
									key={status}
									value={status}
									label={t(`profile.misconceptions.statusOptions.${status}`)}
								/>
							))}
						</SelectContent>
					</Select>
				</label>
				<label className="block text-xs">
					<span className="mb-0.5 block text-[var(--inno-text-subtle)]">
						{t("profile.misconceptions.severity")}: {Math.round(draft.severity * 100)}%
					</span>
					<input
						type="range"
						min={0}
						max={100}
						value={Math.round(draft.severity * 100)}
						onChange={(event) => setDraft({ ...draft, severity: Number(event.target.value) / 100 })}
						className="w-full"
					/>
				</label>
			</div>
			<label className="mt-2 block text-xs">
				<span className="mb-0.5 block text-[var(--inno-text-subtle)]">{t("profile.misconceptions.repair")}</span>
				<Textarea
					className="h-16 max-w-[780px] rounded-lg px-2 py-1.5 text-sm"
					value={draft.repair}
					onChange={(event) => setDraft({ ...draft, repair: event.target.value })}
				/>
			</label>
			{error ? (
				<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>{error}</p>
			) : null}
			<div className="mt-2 flex justify-end gap-2">
				<Button variant="secondary" size="xs" onClick={onDone}>
					{t("common.cancel")}
				</Button>
				<Button variant="primary" size="xs" disabled={saving} onClick={() => void save()}>
					{saving ? t("common.saving") : t("common.save")}
				</Button>
			</div>
		</div>
	);
}
