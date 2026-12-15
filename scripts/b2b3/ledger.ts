import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * E5.2-B2-B3-R1 — durable call ledger and budget guard.
 *
 * The budget is a property of the *ledger*, not of a variable in the process:
 * every call is appended before the request is issued, so a crash, a restart or
 * a second process cannot reset it. A call that was started but whose outcome
 * is unknown still counts — it may have been billed.
 */

export interface LedgerEntry {
	run_id: string;
	call_id: string;
	stage: string;
	case_id: string | null;
	question_id: string | null;
	target_id: string | null;
	arm: "E0" | "E1" | "E2" | "plan" | "teaching" | "other";
	call_type: "plan_generation" | "scoring" | "teaching" | "retry";
	repeat_index: number;
	retry_index: number;
	request_sha256: string;
	plan_sha256: string | null;
	provider_id: string;
	model_id: string;
	requested_at: string;
	completed_at: string | null;
	status: "started" | "ok" | "error" | "timeout" | "invalid_json" | "output_truncated" | "unknown";
	finish_reason: string | null;
	input_tokens: number | null;
	output_tokens: number | null;
	latency_ms: number | null;
	/**
	 * P2 (§B03): the conservative cost reserved for this call *before* it was
	 * sent. It is never released — a failed, timed-out or unknown call may have
	 * been billed, so treating it as free would understate the ceiling. Absent on
	 * rows written before P2 (fixture runs).
	 */
	reserved_cost?: number | null;
	/** P2: the conservative input-token bound the reservation was computed from. */
	reserved_input_tokens?: number | null;
	/** P2: the conservative output-token bound (max_completion_tokens + tolerance). */
	reserved_output_tokens?: number | null;
	/** P2: pricing used, so a later config change cannot reinterpret the ledger. */
	reserved_currency?: string | null;
}

export class BudgetExhaustedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "BudgetExhaustedError";
	}
}

/** Every entry that consumed a real request, including unknown outcomes. */
export function countCalls(entries: readonly LedgerEntry[]): number {
	return new Set(entries.map((entry) => entry.call_id)).size;
}

/** Total entries — the number of requests the provider may have seen. */
export function totalIssued(entries: readonly LedgerEntry[]): number {
	return entries.length;
}

export interface BudgetSummary {
	/** The approved ceiling. */
	approved_max_calls: number;
	/** Unique calls in the ledger, including failures and unknown outcomes. */
	issued_calls: number;
	/** approved - issued, floored at 0. */
	remaining_budget: number;
	/** Calls whose outcome was never learned; charged, never retried silently. */
	unknown_outcome_calls: number;
}

export function summarizeBudget(entries: readonly LedgerEntry[], approvedMaxCalls: number): BudgetSummary {
	const byCall = new Map<string, LedgerEntry>();
	for (const entry of entries) {
		const existing = byCall.get(entry.call_id);
		if (!existing || entry.status !== "started") byCall.set(entry.call_id, entry);
	}
	const issued = byCall.size;
	const unknown = [...byCall.values()].filter((entry) => entry.status === "started" || entry.status === "unknown").length;
	return {
		approved_max_calls: approvedMaxCalls,
		issued_calls: issued,
		remaining_budget: Math.max(0, approvedMaxCalls - issued),
		unknown_outcome_calls: unknown,
	};
}

export class CostLimitExceededError extends Error {
	constructor(message: string, readonly detail: Record<string, unknown> = {}) {
		super(message);
		this.name = "CostLimitExceededError";
	}
}

/**
 * Main-stage quota settlement (approved 2026-12-14).
 *
 * A 156-call run cannot reserve its upper bound for every call at once: the
 * bound is ~1.88M tokens and only ~797k remain under the 900k local budget. The
 * approved strategy keeps the reservation on every call before it is sent, and
 * after a call *completes with verified usage* replaces that call's token
 * reservation with what it actually consumed. Everything else keeps its full
 * reservation — a failure, a timeout, an unknown outcome, a missing or
 * inconsistent usage all leave the ceiling where it was.
 *
 * The original `ledger.jsonl` is append-only and never rewritten. Settlements
 * go to a separate derived file, `settlement.jsonl`, one row per call, so the
 * reservation history stays auditable and the settlement view can be rebuilt
 * from the ledger plus the recorded responses.
 *
 * Only tokens settle. Cost reservations are not touched: the free tier is what
 * this protects, and a token settlement must not silently loosen a CNY ceiling.
 */
export interface SettlementRecord {
	call_id: string;
	run_id: string;
	/** What the ledger reserved for this call, copied for the audit trail. */
	reserved_tokens: number;
	/** What it is charged, after the check. Equal to `reserved_tokens` unless settled. */
	settled_tokens: number;
	basis: "actual_usage" | "reserved";
	reason: string;
	/** The usage the settlement was computed from, when one was verified. */
	actual_input_tokens?: number | null;
	actual_output_tokens?: number | null;
	/**
	 * Main v2: the provider consumed more than the call's conservative
	 * reservation. The record still carries the real usage (the truth must not
	 * be hidden), and the run stops on it; the flag is what lets the ceiling
	 * accounting accept a settled amount above the reservation for this one call.
	 */
	over_reservation?: boolean;
	at: string;
}

/**
 * The settled amount a record is allowed to claim, or `null` when the record
 * cannot be re-derived from its call's completion row.
 *
 * This is the integrity half of the settlement rule (M04): `settle()` writes a
 * row only after the caller verified usage against the saved response, but the
 * file is plain JSON on disk and `occupiedTokens()` must not depend on it being
 * honest. Every settlement is therefore re-checked against the append-only
 * ledger — the same call, a completed `ok` row, and exactly the usage that row
 * recorded. Anything else keeps the full reservation.
 */
function verifySettlement(record: SettlementRecord, entry: LedgerEntry | undefined): number | null {
	if (!entry) return null;
	if (entry.status !== "ok") return null;
	const input = record.actual_input_tokens;
	const output = record.actual_output_tokens;
	const positive = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0;
	if (!positive(input) || !positive(output)) return null;
	// The ledger row is the authority for usage; a record that disagrees with it
	// is not evidence of a lower charge.
	if (entry.input_tokens !== input || entry.output_tokens !== output) return null;
	const settled = input + output;
	if (!positive(settled)) return null;
	const reserved = (entry.reserved_input_tokens ?? 0) + (entry.reserved_output_tokens ?? 0);
	// Main v2: a call that consumed more than its reservation is recorded at its
	// real usage and stops the run. Only a record that says so may exceed the
	// reservation; an unflagged one that does is not trusted.
	if (settled > reserved) {
		if (record.over_reservation !== true) return null;
		if (typeof record.reserved_tokens === "number" && record.reserved_tokens !== reserved) return null;
		return settled;
	}
	// Its own copy of the reservation must match the ledger's.
	if (typeof record.reserved_tokens === "number" && record.reserved_tokens !== reserved) return null;
	return settled;
}

export interface LedgerOptions {
	dir: string;
	runId: string;
	maxCalls: number;
	/**
	 * P2 (§B03): the approved cost ceiling, in the config's currency. When set,
	 * `reserve()` refuses a call whose reservation would push the cumulative
	 * reservation above it. `null` means the run has no cost ceiling (fixture).
	 */
	maxCost?: number | null;
	/**
	 * P3: the approved *token* ceiling (the free-tier reservation). Checked the
	 * same way and at the same moment as `maxCost`; `null` means no token
	 * ceiling. A run may carry both.
	 */
	maxTokens?: number | null;
	/**
	 * Main: settle completed calls at their verified usage instead of keeping the
	 * full reservation. Off unless the approval names it, so a run that did not
	 * receive this decision keeps the stricter P3 behaviour.
	 */
	settleTokens?: boolean;
}

/**
 * One run's ledger. `reserve()` is synchronous with respect to the in-process
 * call path: it appends the `started` row before returning, so the next
 * `reserve()` in the same process sees it. Cross-process safety comes from the
 * durable file plus `--resume` refusing to start when another process owns the
 * run (a lock file is written at run start by the runner).
 */
export class CallLedger {
	private constructor(private readonly options: LedgerOptions) {}

	static async open(options: LedgerOptions): Promise<CallLedger> {
		const ledger = new CallLedger(options);
		await mkdir(options.dir, { recursive: true });
		return ledger;
	}

	get path(): string {
		return join(this.options.dir, "ledger.jsonl");
	}

	async read(): Promise<LedgerEntry[]> {
		try {
			const text = await readFile(this.path, "utf-8");
			return text
				.split("\n")
				.filter((line) => line.trim().length > 0)
				.map((line) => JSON.parse(line) as LedgerEntry);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
			throw err;
		}
	}

	/**
	 * Calls already issued for this run, from the durable file. A call has a
	 * start row and (usually) a completion row; the budget counts the call once.
	 */
	async used(): Promise<number> {
		return new Set((await this.read()).map((row) => row.call_id)).size;
	}

	/** Remaining budget for this run, computed from the ledger. */
	async remaining(): Promise<number> {
		return Math.max(0, this.options.maxCalls - (await this.used()));
	}

	/**
	 * P2 (§B03): the sum of conservative cost reservations, one per unique call.
	 *
	 * A start row carries the reservation; the completion row copies it. Both
	 * count once. A row with no reservation (pre-P2 fixture rows) contributes
	 * nothing, which is correct for a run that never had a cost ceiling.
	 */
	async reservedCost(): Promise<number> {
		const rows = await this.read();
		const byCall = new Map<string, LedgerEntry>();
		for (const row of rows) {
			const existing = byCall.get(row.call_id);
			if (!existing || row.status !== "started") byCall.set(row.call_id, row);
		}
		let total = 0;
		for (const entry of byCall.values()) {
			if (typeof entry.reserved_cost === "number" && Number.isFinite(entry.reserved_cost)) total += entry.reserved_cost;
		}
		return total;
	}

	/**
	 * P3: the sum of conservative *token* reservations, one per unique call.
	 *
	 * The free tier is measured in tokens, not currency, so the ceiling that
	 * protects it is a token ceiling. It uses the same rows as `reservedCost`,
	 * which is why there is no separate quota ledger.
	 *
	 * This is the raw reservation sum, kept for audit. It is not what the
	 * ceiling is checked against when settlement is on — see `occupiedTokens`.
	 */
	async reservedTokens(): Promise<number> {
		const rows = await this.read();
		const byCall = new Map<string, LedgerEntry>();
		for (const row of rows) {
			const existing = byCall.get(row.call_id);
			if (!existing || row.status !== "started") byCall.set(row.call_id, row);
		}
		let total = 0;
		for (const entry of byCall.values()) {
			const input = typeof entry.reserved_input_tokens === "number" ? entry.reserved_input_tokens : 0;
			const output = typeof entry.reserved_output_tokens === "number" ? entry.reserved_output_tokens : 0;
			total += input + output;
		}
		return total;
	}

	/** The settlement view, one row per call. Empty when no call has settled. */
	async readSettlements(): Promise<SettlementRecord[]> {
		try {
			const text = await readFile(this.settlementPath, "utf-8");
			return text.split("\n").filter((line) => line.trim().length > 0).map((line) => JSON.parse(line) as SettlementRecord);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
			return [];
		}
	}

	get settlementPath(): string {
		return join(this.options.dir, "settlement.jsonl");
	}

	/** Whether this run settles verified usage instead of keeping every reservation. */
	get settlementEnabled(): boolean {
		return this.options.settleTokens === true;
	}

	/** The approved token ceiling this run enforces, when it has one. */
	get tokenCeiling(): number | null {
		return typeof this.options.maxTokens === "number" ? this.options.maxTokens : null;
	}

	/**
	 * The token occupancy the ceiling is checked against.
	 *
	 * Without settlement this is exactly `reservedTokens()`. With it, a call that
	 * settled counts its settled amount and every other call still counts its
	 * full reservation — so an in-flight or failed call keeps the ceiling it was
	 * granted, and only verified usage can lower it.
	 *
	 * A settlement record is only *trusted* when it can be re-derived from the
	 * ledger: the call must have a completion row, that row must be `ok`, and the
	 * usage the record names must be exactly the usage the row recorded. A
	 * missing, malformed, negative, non-integer or mismatched record does not
	 * lower the reservation — a corrupted settlement file must never buy quota.
	 */
	async occupiedTokens(): Promise<number> {
		if (!this.options.settleTokens) return this.reservedTokens();
		const rows = await this.read();
		const byCall = new Map<string, LedgerEntry>();
		for (const row of rows) {
			const existing = byCall.get(row.call_id);
			if (!existing || row.status !== "started") byCall.set(row.call_id, row);
		}
		const settled = new Map<string, number>();
		for (const record of await this.readSettlements()) {
			// The first settlement for a call wins; a later duplicate is ignored.
			if (settled.has(record.call_id)) continue;
			const verified = verifySettlement(record, byCall.get(record.call_id));
			if (verified === null) continue;
			settled.set(record.call_id, verified);
		}
		let total = 0;
		for (const entry of byCall.values()) {
			const fixed = settled.get(entry.call_id);
			if (typeof fixed === "number") {
				total += fixed;
				continue;
			}
			const input = typeof entry.reserved_input_tokens === "number" ? entry.reserved_input_tokens : 0;
			const output = typeof entry.reserved_output_tokens === "number" ? entry.reserved_output_tokens : 0;
			total += input + output;
		}
		return total;
	}

	/**
	 * Settle a completed call at its verified usage. Idempotent: the first
	 * settlement for a call is kept and a second one is ignored, so a resumed
	 * process cannot charge the same call twice or re-open a settled ceiling.
	 *
	 * The caller is responsible for having verified the usage against the saved
	 * response; this method only records the decision. It never rewrites the
	 * ledger — the reservation stays visible there.
	 */
	async settle(input: {
		callId: string;
		actualInputTokens: number;
		actualOutputTokens: number;
		reason: string;
	}): Promise<SettlementRecord | null> {
		if (!this.options.settleTokens) return null;
		const existing = (await this.readSettlements()).find((record) => record.call_id === input.callId);
		if (existing) return null;
		const rows = await this.read();
		const entry = rows.find((row) => row.call_id === input.callId);
		if (!entry) return null;
		const reserved = (entry.reserved_input_tokens ?? 0) + (entry.reserved_output_tokens ?? 0);
		const settled = input.actualInputTokens + input.actualOutputTokens;
		const record: SettlementRecord = {
			call_id: input.callId,
			run_id: this.options.runId,
			reserved_tokens: reserved,
			settled_tokens: settled,
			basis: "actual_usage",
			reason: input.reason,
			actual_input_tokens: input.actualInputTokens,
			actual_output_tokens: input.actualOutputTokens,
			// Main v2: the provider can consume more than the byte-based bound.
			// The real usage is recorded either way; the caller sees the flag and
			// stops the run.
			...(settled > reserved ? { over_reservation: true } : {}),
			at: new Date().toISOString(),
		};
		await appendFile(this.settlementPath, JSON.stringify(record) + "\n", "utf-8");
		return record;
	}

	/** Issued / remaining / unknown, for reporting and for the pre-run gate. */
	async budget(): Promise<BudgetSummary> {
		return summarizeBudget(await this.read(), this.options.maxCalls);
	}

	/** Whether this logical task already consumed a call (a retry gets a new id, the task does not). */
	async callsForTask(predicate: (entry: LedgerEntry) => boolean): Promise<LedgerEntry[]> {
		const rows = await this.read();
		const byCall = new Map<string, LedgerEntry>();
		for (const row of rows) {
			if (!predicate(row)) continue;
			const existing = byCall.get(row.call_id);
			if (!existing || row.status !== "started") byCall.set(row.call_id, row);
		}
		return [...byCall.values()];
	}

	/**
	 * Reserve one call. Throws `BudgetExhaustedError` when the reservation would
	 * exceed `maxCalls`. The row is durable before the caller issues the request.
	 */
	async reserve(entry: Omit<LedgerEntry, "call_id" | "run_id" | "requested_at" | "completed_at" | "status">): Promise<LedgerEntry> {
		const used = await this.used();
		if (used >= this.options.maxCalls) {
			throw new BudgetExhaustedError(`call budget exhausted: ${used}/${this.options.maxCalls}`);
		}
		// P2 (§B03): the reservation is checked against the cumulative ceiling
		// *before* the row is written, so a refused call never reaches the
		// provider. Every issued call keeps its reservation; none is released.
		const maxCost = this.options.maxCost;
		if (typeof maxCost === "number") {
			const reserved = await this.reservedCost();
			const next = typeof entry.reserved_cost === "number" && Number.isFinite(entry.reserved_cost) ? entry.reserved_cost : 0;
			if (reserved + next > maxCost + 1e-12) {
				throw new CostLimitExceededError(
					`cost budget exhausted: reserved ${reserved.toFixed(6)} + next ${next.toFixed(6)} > approved ${maxCost}`,
					{ reserved, next, approved: maxCost },
				);
			}
		}
		// P3: the free tier is a token ceiling. Checked before the row is written,
		// exactly like the cost ceiling. Without settlement the check is the sum of
		// reservations and nothing is ever released; with settlement a completed
		// call counts its verified usage instead (see `occupiedTokens`).
		const maxTokens = this.options.maxTokens;
		if (typeof maxTokens === "number") {
			const occupied = await this.occupiedTokens();
			const nextTokens = (entry.reserved_input_tokens ?? 0) + (entry.reserved_output_tokens ?? 0);
			if (occupied + nextTokens > maxTokens) {
				throw new CostLimitExceededError(
					`free-quota token budget exhausted: reserved ${occupied} + next ${nextTokens} > approved ${maxTokens}`,
					{ reserved_tokens: occupied, next_tokens: nextTokens, approved_tokens: maxTokens },
				);
			}
		}
		const rows = await this.read();
		const sequence = new Set(rows.map((row) => row.call_id)).size + 1;
		const row: LedgerEntry = {
			...entry,
			run_id: this.options.runId,
			call_id: `call_${String(sequence).padStart(5, "0")}`,
			requested_at: new Date().toISOString(),
			completed_at: null,
			status: "started",
		};
		await appendFile(this.path, JSON.stringify(row) + "\n", "utf-8");
		return row;
	}

	/** Record the outcome of a reserved call as a new row (the start row stays). */
	async complete(callId: string, outcome: Pick<LedgerEntry, "status" | "finish_reason" | "input_tokens" | "output_tokens" | "latency_ms">): Promise<void> {
		const rows = await this.read();
		const start = rows.find((row) => row.call_id === callId && row.status === "started");
		if (!start) throw new Error(`no started call ${callId}`);
		const finished: LedgerEntry = {
			...start,
			...outcome,
			status: outcome.status,
			completed_at: new Date().toISOString(),
		};
		await appendFile(this.path, JSON.stringify(finished) + "\n", "utf-8");
	}

	/** Mark a reserved call whose outcome was never learned (crash, kill). */
	async markUnknown(callId: string): Promise<void> {
		await this.complete(callId, { status: "unknown", finish_reason: "outcome_unknown", input_tokens: null, output_tokens: null, latency_ms: null });
	}

	/**
	 * Collapse start/complete pairs into one row per call, for reporting. A
	 * started row without a completion is reported as `unknown`.
	 */
	async summary(): Promise<{ calls: number; byStatus: Record<string, number>; entries: LedgerEntry[] }> {
		const rows = await this.read();
		const byCall = new Map<string, LedgerEntry>();
		for (const row of rows) {
			const existing = byCall.get(row.call_id);
			if (!existing || row.status !== "started") byCall.set(row.call_id, row);
		}
		const entries = [...byCall.values()];
		const byStatus: Record<string, number> = {};
		for (const entry of entries) {
			const status = entry.status === "started" ? "unknown" : entry.status;
			byStatus[status] = (byStatus[status] ?? 0) + 1;
		}
		return { calls: entries.length, byStatus, entries };
	}
}

/** Consecutive-failure tracker used by the stop conditions. */
export class FailureStreak {
	private streak = 0;

	constructor(private readonly limit: number) {}

	record(status: string): void {
		this.streak = status === "error" || status === "timeout" ? this.streak + 1 : 0;
	}

	get tripped(): boolean {
		return this.streak >= this.limit;
	}

	get current(): number {
		return this.streak;
	}
}

export function ledgerDir(root: string, runId: string): string {
	return join(root, "call-ledger", runId);
}

export function ensureParent(path: string): string {
	return dirname(path);
}
