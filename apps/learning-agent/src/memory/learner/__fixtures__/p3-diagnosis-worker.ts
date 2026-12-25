/**
 * Test-only worker for E5.2-B3-P3 (not a `.test.ts`, so vitest never collects it).
 *
 * It drives the real L1 store in a *separate process*, which is what makes the
 * "incremental vs batched vs rebuilt vs restarted" comparison meaningful: a
 * restart is a real second process taking over the same data directory, never a
 * reset of an in-memory object.
 *
 * Usage (plain argv entries, no shell quoting):
 *   run   <dir> <policy> <stepsJson>   apply steps through the production write path
 *   batch <dir> <policy> <stepsJson>   append the events first, then project the batch once
 *   read  <dir> <policy|as-is>         boot only, then snapshot
 *
 * `<policy>` is off | repairing | suggest | reactivate, or `as-is` to boot
 * without applying a policy — the pure "restart and read what was persisted"
 * case. A real server always applies its configured policy at boot, which the
 * non-`as-is` values reproduce (that also refolds the whole history once, the
 * same way a rule-version bump does).
 *
 * Step kinds:
 *   evidence   append + project, one row at a time (strategy B)
 *   manual     a human status, stamped at the watermark the human observed
 *   rebuild    the public full-rebuild entry (strategy E)
 *   downgrade  rewrite the stored derived state as rule version 1 / projection
 *              version 3 without touching the ledger, then exit. The next boot
 *              must rebuild it; nothing is printed because printing would load
 *              (and therefore repair) the profile.
 */

import {
	diagnosisPayloadDigest,
	type DiagnosisDigestFields,
	type DiagnosisStatePolicy,
	type FoldVerdict,
} from "../../../shared/misconception-fold.js";
import { appendEvent } from "../event-log.js";
import { createLearningEvidenceEvent } from "../evidence.js";
import { nextManualStamp, withoutStaleClosureProposal } from "../projection.js";
import {
	initializeLearnerStore,
	loadEvents,
	loadProfile,
	mutateProfile,
	rebuildLearnerProjection,
	recordEventAndUpdateProfile,
	setDiagnosisPolicy,
} from "../profile-store.js";
import type { Misconception } from "../types.js";

const MISCONCEPTION_ID = "misc_p3_worker";
const CONCEPT_ID = "concept_p3";

type HintLevel = 0 | 1 | 2 | 3;
type MisconceptionStatus = "active" | "repairing" | "resolved" | "stale";

interface EvidenceShape {
	key: string;
	verdict: FoldVerdict;
	item: string | null;
	hint: HintLevel;
	tamper?: boolean;
}

type Step =
	| ({ kind: "evidence" } & EvidenceShape)
	| { kind: "manual"; status: MisconceptionStatus }
	| { kind: "rebuild" }
	| { kind: "downgrade" };

const [, , mode, dir, policy, stepsJson] = process.argv;
if (!mode || !dir || !policy) throw new Error("missing arguments");

function evidenceEvent(step: EvidenceShape) {
	const event = createLearningEvidenceEvent("worker", {
		concept_id: CONCEPT_ID,
		kind: step.hint > 0 ? "guided_recall" : "application",
		result: step.verdict === "misconception_present" ? "incorrect" : "correct",
		hint_level: step.hint,
		evaluator: "rubric",
		evaluator_confidence: 0.8,
		dedupe_key: step.key,
	});
	const fields: DiagnosisDigestFields = {
		summary_version: 1,
		misconception_id: MISCONCEPTION_ID,
		verdict: step.verdict,
		question_id: `q_${step.key}`,
		question_version: "1",
		attempt_id: `att_${step.key}`,
		item_key: step.item,
		plan_misconception_id: MISCONCEPTION_ID,
		plan_question_id: `q_${step.key}`,
		plan_question_version: "1",
		material_conflict: false,
		unresolved_contradiction: false,
		revoked: false,
	};
	event.evidence!.diagnosis = { ...fields, payload_digest: diagnosisPayloadDigest(fields) };
	if (step.tamper) {
		// A row whose stored summary no longer hashes to its own digest: the exact
		// shape the fold must freeze on, and the one a hand edit produces.
		event.evidence!.diagnosis.verdict = "partial_understanding";
	}
	return event;
}

async function ensureRecord(): Promise<void> {
	await mutateProfile(dir, (profile) => {
		if (profile.misconceptions.some((item) => item.misconception_id === MISCONCEPTION_ID)) return false;
		profile.misconceptions.push({
			misconception_id: MISCONCEPTION_ID,
			concept_id: CONCEPT_ID,
			description: "认为赋值会创建独立副本",
			status: "active",
			severity: 0.5,
			confidence: 0.4,
			first_seen_at: "2026-11-01T00:00:00.000Z",
			last_seen_at: "2026-11-01T00:00:00.000Z",
			evidence_ids: [],
			origin_event_id: null,
			repair_strategy: "",
		});
		return true;
	});
}

async function snapshot() {
	const profile = await loadProfile(dir);
	const item = profile.misconceptions.find((record) => record.misconception_id === MISCONCEPTION_ID);
	return {
		status: item?.status ?? null,
		diagnosis_state: item?.diagnosis_state ?? null,
		manual_status: item?.manual?.status ?? null,
		evidence_count: item?.evidence_ids.length ?? 0,
		applied_seq: profile.projection?.applied_seq ?? null,
		rule_version: profile.projection?.rule_version ?? null,
	};
}

async function main(): Promise<void> {
	const status = await initializeLearnerStore(dir);
	if (status.mode !== "owner") throw new Error(`worker is not the owner: ${status.mode}`);
	// Same order the server uses at boot: ownership, then the configured policy.
	if (policy !== "as-is") {
		await setDiagnosisPolicy(dir, policy as DiagnosisStatePolicy);
	}
	await ensureRecord();

	const steps = JSON.parse(stepsJson ?? "[]") as Step[];

	if (mode === "batch") {
		// Write the events first and let a *later* projection fold the whole batch
		// in one commit: the crash window, in contrast to `run`'s one row at a time.
		for (const step of steps) {
			if (step.kind !== "evidence") throw new Error("batch mode only accepts evidence steps");
			await appendEvent(dir, evidenceEvent(step), { maxBytes: 1024 * 1024 });
		}
		// Refresh the process's ledger watermark, exactly as a business read does;
		// without it the same process would still believe nothing is pending.
		await loadEvents(dir);
		process.stdout.write(JSON.stringify(await snapshot()));
		return;
	}

	if (mode === "run") {
		for (const step of steps) {
			if (step.kind === "evidence") {
				await recordEventAndUpdateProfile(dir, evidenceEvent(step));
				continue;
			}
			if (step.kind === "manual") {
				// Mirrors the production PATCH: the human decision, stamped at the
				// watermark the human observed, with no stale proposal left beside it.
				await mutateProfile(dir, (profile) => {
					const index = profile.misconceptions.findIndex((record) => record.misconception_id === MISCONCEPTION_ID);
					if (index < 0) return false;
					const item = profile.misconceptions[index]!;
					profile.misconceptions[index] = withoutStaleClosureProposal({
						...item,
						status: step.status,
						manual: { ...(item.manual ?? {}), status: nextManualStamp(profile) },
					});
					return true;
				});
				continue;
			}
			if (step.kind === "downgrade") {
				// Historical compatibility: rewrite only the *derived* state as the
				// old rule version, leaving the ledger untouched. Loading (even the
				// snapshot below) would repair it, so this mode prints nothing.
				await mutateProfile(dir, (profile) => {
					const index = profile.misconceptions.findIndex((record) => record.misconception_id === MISCONCEPTION_ID);
					if (index < 0) return false;
					const item = profile.misconceptions[index]!;
					profile.misconceptions[index] = {
						...item,
						status: "resolved",
						diagnosis_state: {
							rule_version: 1,
							applied_seq: 0,
							cycle_items: ["stem:stale"],
							cycle_started_by_seq: null,
							proposed_resolved: true,
						} as unknown as Misconception["diagnosis_state"],
					};
					profile.projection = { applied_seq: profile.projection?.applied_seq ?? 0, rule_version: 3 };
					return true;
				});
				process.stdout.write(JSON.stringify({ downgraded: true }));
				return;
			}
			// A real rebuild through the public entry point.
			await rebuildLearnerProjection(dir);
		}
	}

	process.stdout.write(JSON.stringify(await snapshot()));
}

main().catch((err) => {
	process.stderr.write(`WORKER-ERROR ${String((err as Error)?.stack ?? err)}\n`);
	process.exit(1);
});
