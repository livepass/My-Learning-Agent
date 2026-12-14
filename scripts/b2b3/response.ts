import type { ProviderReply, ReplyStatus } from "./arms.js";
import { sha256, sha256Json } from "./hash.js";

/**
 * E5.2-B2-B3-Pilot — the complete provider response, saved before parsing.
 *
 * R2 saved only the reply text and rebuilt the reply as
 * `{status: "ok", finish_reason: "recovered"}` on resume. That changed the
 * failure classification: a timeout or a truncated reply came back as a
 * successful one, and the ledger's record of what happened was lost.
 *
 * The record below is the durable form. Recovery reads it and *keeps* the
 * original status; nothing is upgraded to `ok`. Fields the provider did not
 * return stay `null` — a model version is never inferred.
 */

export interface ProviderResponseRecord {
	call_id: string;
	logical_task_id: string;
	requested_model_id: string;
	returned_model_id: string | null;
	model_version: string | null;
	/** `ok | error | timeout | invalid_json | output_truncated` — the classification the run used. */
	status: ReplyStatus;
	finish_reason: string | null;
	http_status: number | null;
	error_type: string | null;
	raw_response_text: string;
	input_tokens: number | null;
	output_tokens: number | null;
	latency_ms: number | null;
	/** The parameters actually sent (never the credential or an auth header). */
	request_parameters: Record<string, unknown>;
	/**
	 * P2 (§B04): the raw HTTP exchange — request body, raw response body, safe
	 * response headers, request id, full usage object and reasoning tokens.
	 * Absent on fixture replies and on records written before P2.
	 */
	exchange?: unknown;
	saved_at: string;
}

export interface ResponseInput {
	callId: string;
	taskId: string;
	requestedModelId: string;
	reply: ProviderReply;
	requestParameters: Record<string, unknown>;
	/** The raw HTTP exchange, for a live call. Omitted for a fixture reply. */
	exchange?: unknown;
}

export function buildResponseRecord(input: ResponseInput): ProviderResponseRecord {
	return {
		call_id: input.callId,
		logical_task_id: input.taskId,
		requested_model_id: input.requestedModelId,
		returned_model_id: input.reply.returned_model_id ?? null,
		model_version: null,
		status: input.reply.status,
		finish_reason: input.reply.finish_reason,
		http_status: input.reply.http_status ?? null,
		error_type: input.reply.error_type ?? null,
		raw_response_text: input.reply.text,
		input_tokens: input.reply.usage.input_tokens,
		output_tokens: input.reply.usage.output_tokens,
		latency_ms: input.reply.latency_ms,
		request_parameters: input.requestParameters,
		...(input.exchange === undefined ? {} : { exchange: input.exchange }),
		saved_at: new Date().toISOString(),
	};
}

/**
 * Rebuild the reply from a saved record without changing its classification.
 * `finish_reason` is the recorded one, never a synthetic "recovered".
 */
export function replyFromRecord(record: ProviderResponseRecord): ProviderReply {
	return {
		text: record.raw_response_text,
		status: record.status,
		finish_reason: record.finish_reason,
		usage: { input_tokens: record.input_tokens, output_tokens: record.output_tokens },
		latency_ms: record.latency_ms ?? 0,
		...(record.http_status === null ? {} : { http_status: record.http_status }),
		...(record.returned_model_id === null ? {} : { returned_model_id: record.returned_model_id }),
		...(record.error_type === null ? {} : { error_type: record.error_type }),
	};
}

/**
 * P1 (§13): the hash covers the *whole* record, not just the reply text.
 *
 * R2/P0 stored a hash of `raw_response_text` only, so a record whose `status`
 * was changed from `timeout` to `ok` — or whose token counts, returned model
 * or finish_reason were edited — still passed. Canonical JSON keeps key order
 * and pretty-printing out of the comparison while any field value or presence
 * changes the hash.
 */
export function responseHash(record: ProviderResponseRecord): string {
	return sha256Json(record);
}

/**
 * The fields the hash is expected to protect. Kept as a list so a future field
 * added to the record without being included here is visible in review; the
 * hash itself is computed over the whole object.
 */
export const RESPONSE_RECORD_FIELDS = [
	"call_id",
	"logical_task_id",
	"requested_model_id",
	"returned_model_id",
	"model_version",
	"status",
	"finish_reason",
	"http_status",
	"error_type",
	"raw_response_text",
	"input_tokens",
	"output_tokens",
	"latency_ms",
	"request_parameters",
	"exchange",
	"saved_at",
] as const;

/** The text hash R2 stored on the task, kept for the text file's own check. */
export function rawTextHash(record: ProviderResponseRecord): string {
	return sha256(record.raw_response_text);
}

export class EvidenceIntegrityError extends Error {
	constructor(message: string, readonly detail: Record<string, unknown> = {}) {
		super(message);
		this.name = "EvidenceIntegrityError";
	}
}

/**
 * A status that must stop the run immediately: repeating the request cannot
 * fix an invalid credential, a missing model or an incompatible endpoint.
 */
export function isFatalConfigurationStatus(record: ProviderResponseRecord): boolean {
	if (record.http_status === 401 || record.http_status === 403) return true;
	if (record.http_status === 404) return true;
	return record.error_type === "credential_invalid"
		|| record.error_type === "model_not_found"
		|| record.error_type === "protocol_incompatible";
}

/** The provider's code for "free tier exhausted and stop-when-used-up is on". */
export const FREE_TIER_EXHAUSTED_CODE = "AllocationQuota.FreeTierOnly";

/**
 * P3: whether a reply is the free-tier exhaustion signal (HTTP 403 with
 * `AllocationQuota.FreeTierOnly`). The error body is kept on the record, so the
 * code is read from there rather than inferred from the status alone.
 */
export function isFreeTierExhausted(record: ProviderResponseRecord): boolean {
	if (record.http_status !== 403) return false;
	return record.raw_response_text.includes(FREE_TIER_EXHAUSTED_CODE);
}
