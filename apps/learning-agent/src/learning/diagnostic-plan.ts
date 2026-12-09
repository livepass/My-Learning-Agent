/**
 * E5.2-B2-B1 — 专项诊断计划的类型与运行时校验。
 *
 * 设计来源：`docs/e5/E5.2-B2-A1-R1/prototype/diagnostic-core.mts`（已冻结的 R1 原型）。
 * 迁移原则：
 *
 * 1. **运行时校验，不依赖 TypeScript 类型。** 计划的真实来源是模型 JSON 与
 *    持久化读回的历史记录，两者都不可信；`null as MisconceptionDiagnosticPlan`
 *    在编译期完全合法。因此入口参数是 `unknown`。
 * 2. **服务端权威字段不来自模型。** `misconception_id` / `question_id` /
 *    `question_version` / `question_kind` / `target_description_snapshot`
 *    由服务端装配；模型只能提案指标与证据组。
 * 3. **结构合法 ≠ 有诊断价值。** 本模块只保证结构；语义质量仍由人工复核。
 */

import type {
	DiagnosticGroupPurpose,
	DiagnosticIndicatorSide,
	MisconceptionDiagnosticPlan,
} from "../memory/learner/types.js";

export const DIAGNOSTIC_VERSION = "d1" as const;

/** 引文长度上限（UTF-16 code units）。草案值，需用真实作答长度分布校准。 */
export const MAX_QUOTE_CHARS = 200;
/** 指标总数上限。 */
export const MAX_DIAGNOSTIC_INDICATORS = 12;
/** 证据组总数上限。 */
export const MAX_DIAGNOSTIC_GROUPS = 8;
/** 单条指标描述上限。 */
export const MAX_INDICATOR_DESCRIPTION_CHARS = 400;
/** 指标/组 id 上限（`^[a-z0-9][a-z0-9_]*$`）。 */
export const MAX_DIAGNOSTIC_ID_CHARS = 48;
/** 误区身份上限。 */
export const MAX_MISCONCEPTION_ID_CHARS = 200;

// 契约类型的唯一所有者是 `memory/learner/types.ts`（与 `MisconceptionRepairTarget`
// 同一位置），这里只做 re-export，避免出现第二份定义。
export type {
	DiagnosticIndicator,
	DiagnosticIndicatorSide,
	DiagnosticEvidenceGroup,
	DiagnosticGroupPurpose,
	MisconceptionDiagnosticPlan,
} from "../memory/learner/types.js";

/** 模型提案：只含模型可以提出的部分。 */
export interface DiagnosticPlanProposal {
	correct_understanding_indicators: unknown;
	misconception_indicators: unknown;
	evidence_groups: unknown;
}

export type PlanValidation =
	| { ok: true; plan: MisconceptionDiagnosticPlan }
	| { ok: false; errors: string[] };

const ID_PATTERN = /^[a-z0-9][a-z0-9_]*$/;
const PURPOSES: readonly DiagnosticGroupPurpose[] = [
	"required_correct_understanding",
	"supporting_correct_understanding",
	"misconception_signature",
];
const QUESTION_KINDS = ["free_recall", "application", "transfer"] as const;

const PLAN_KEYS = new Set([
	"diagnostic_version",
	"misconception_id",
	"target_description_snapshot",
	"question_id",
	"question_version",
	"question_kind",
	"correct_understanding_indicators",
	"misconception_indicators",
	"evidence_groups",
]);
const INDICATOR_KEYS = new Set(["indicator_id", "side", "description"]);
const GROUP_KEYS = new Set(["group_id", "purpose", "indicator_ids", "matching"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unknownKeys(value: Record<string, unknown>, allowed: Set<string>): string[] {
	return Object.keys(value).filter((key) => !allowed.has(key));
}

function isBoundedText(value: unknown, maxChars: number): value is string {
	return typeof value === "string" && value.trim().length > 0 && value.length <= maxChars;
}

function isDiagnosticId(value: unknown): value is string {
	return typeof value === "string" && value.length <= MAX_DIAGNOSTIC_ID_CHARS && ID_PATTERN.test(value);
}

/**
 * 运行时校验一份计划。
 *
 * 覆盖的 18 类情形（对应任务书 §6.1）：
 *   null / undefined / 数组 / 非对象 / 字段类型 / 未知字段 / 非法版本 /
 *   非法 side / 非法 purpose / 非法 matching / 空描述 / 超长描述 /
 *   重复 indicator_id / 重复 group_id / 重复组内引用 / 悬空引用 /
 *   跨侧别引用 / 缺必要组 / 缺 signature 组 / 正确指标不在任何组
 */
export function validateDiagnosticPlan(input: unknown): PlanValidation {
	const errors: string[] = [];

	if (input === null || input === undefined) return { ok: false, errors: ["计划为空"] };
	if (Array.isArray(input)) return { ok: false, errors: ["计划是数组，期望对象"] };
	if (!isPlainObject(input)) return { ok: false, errors: [`计划是 ${typeof input}，期望对象`] };

	const extra = unknownKeys(input, PLAN_KEYS);
	if (extra.length > 0) errors.push(`计划包含未知字段: ${extra.join(", ")}`);

	if (input.diagnostic_version !== DIAGNOSTIC_VERSION) errors.push("diagnostic_version 不受支持");
	if (!isBoundedText(input.misconception_id, MAX_MISCONCEPTION_ID_CHARS)) errors.push("misconception_id 不合法");
	if (!isBoundedText(input.target_description_snapshot, MAX_INDICATOR_DESCRIPTION_CHARS)) {
		errors.push("target_description_snapshot 不合法");
	}
	if (!isBoundedText(input.question_id, MAX_MISCONCEPTION_ID_CHARS)) errors.push("question_id 不合法");
	if (!isBoundedText(input.question_version, MAX_MISCONCEPTION_ID_CHARS)) errors.push("question_version 不合法");
	if (typeof input.question_kind !== "string"
		|| !(QUESTION_KINDS as readonly string[]).includes(input.question_kind)) {
		errors.push("question_kind 不合法");
	}

	if (!Array.isArray(input.correct_understanding_indicators)) errors.push("correct_understanding_indicators 必须是数组");
	if (!Array.isArray(input.misconception_indicators)) errors.push("misconception_indicators 必须是数组");
	if (!Array.isArray(input.evidence_groups)) errors.push("evidence_groups 必须是数组");
	if (errors.length > 0) return { ok: false, errors };

	const correctList = input.correct_understanding_indicators as unknown[];
	const wrongList = input.misconception_indicators as unknown[];
	const groups = input.evidence_groups as unknown[];

	if (correctList.length === 0) errors.push("没有正确理解指标");
	if (wrongList.length === 0) errors.push("没有误区指标");
	if (correctList.length + wrongList.length > MAX_DIAGNOSTIC_INDICATORS) {
		errors.push(`指标数量超过上限 ${MAX_DIAGNOSTIC_INDICATORS}`);
	}
	if (groups.length === 0) errors.push("没有证据组");
	if (groups.length > MAX_DIAGNOSTIC_GROUPS) errors.push(`证据组数量超过上限 ${MAX_DIAGNOSTIC_GROUPS}`);

	// --- 指标 ---
	const ids = new Set<string>();
	const sides = new Map<string, DiagnosticIndicatorSide>();

	const checkIndicator = (raw: unknown, expectedSide: DiagnosticIndicatorSide, label: string) => {
		if (!isPlainObject(raw)) {
			errors.push(`${label} 不是对象`);
			return;
		}
		const extraKeys = unknownKeys(raw, INDICATOR_KEYS);
		if (extraKeys.length > 0) errors.push(`${label} 包含未知字段: ${extraKeys.join(", ")}`);

		const id = raw.indicator_id;
		if (!isDiagnosticId(id)) {
			errors.push(`${label} 的 indicator_id 不合法: ${String(id)}`);
			return;
		}
		if (ids.has(id)) errors.push(`indicator_id 重复: ${id}`);
		ids.add(id);
		sides.set(id, expectedSide);

		// 数组位置即权威：放在 correct 数组里就只能是 correct。
		if (raw.side !== expectedSide) errors.push(`side 与所在数组不一致: ${id}`);
		if (!isBoundedText(raw.description, MAX_INDICATOR_DESCRIPTION_CHARS)) {
			errors.push(`指标描述不合法: ${id}`);
		}
	};

	for (const raw of correctList) checkIndicator(raw, "correct_understanding", "正确理解指标");
	for (const raw of wrongList) checkIndicator(raw, "misconception", "误区指标");

	// --- 证据组 ---
	const groupIds = new Set<string>();
	const membership = new Map<string, string>();
	const correctIndicators = new Set<string>();
	for (const id of ids) if (sides.get(id) === "correct_understanding") correctIndicators.add(id);

	let requiredGroups = 0;
	let signatureGroups = 0;

	for (const raw of groups) {
		if (!isPlainObject(raw)) {
			errors.push("证据组不是对象");
			continue;
		}
		const extraKeys = unknownKeys(raw, GROUP_KEYS);
		if (extraKeys.length > 0) errors.push(`证据组包含未知字段: ${extraKeys.join(", ")}`);

		const gid = raw.group_id;
		if (!isDiagnosticId(gid)) {
			errors.push(`group_id 不合法: ${String(gid)}`);
			continue;
		}
		if (groupIds.has(gid)) errors.push(`group_id 重复: ${gid}`);
		groupIds.add(gid);

		if (typeof raw.purpose !== "string" || !PURPOSES.includes(raw.purpose as DiagnosticGroupPurpose)) {
			errors.push(`证据组 purpose 不合法: ${gid}`);
			continue;
		}
		const purpose = raw.purpose as DiagnosticGroupPurpose;
		if (purpose === "required_correct_understanding") requiredGroups += 1;
		if (purpose === "misconception_signature") signatureGroups += 1;

		if (raw.matching !== "any" && raw.matching !== "all") errors.push(`证据组 matching 不合法: ${gid}`);

		const refs = raw.indicator_ids;
		if (!Array.isArray(refs) || refs.length === 0) {
			errors.push(`证据组 indicator_ids 不合法: ${gid}`);
			continue;
		}
		if (refs.length > MAX_DIAGNOSTIC_INDICATORS) errors.push(`证据组引用过多: ${gid}`);

		const seenInGroup = new Set<string>();
		for (const ref of refs) {
			if (typeof ref !== "string" || !ids.has(ref)) {
				errors.push(`悬空的指标引用: ${gid} -> ${String(ref)}`);
				continue;
			}
			if (seenInGroup.has(ref)) {
				errors.push(`证据组内重复引用: ${gid} -> ${ref}`);
				continue;
			}
			seenInGroup.add(ref);

			// 组目的必须与指标侧别一致，否则“正确理解组”可以被误区指标满足。
			const expected: DiagnosticIndicatorSide =
				purpose === "misconception_signature" ? "misconception" : "correct_understanding";
			if (sides.get(ref) !== expected) errors.push(`组目的与指标侧别冲突: ${gid} -> ${ref}`);

			// 一个指标只能属于一个组：多组归属会让“满足”计数出现歧义。
			const previous = membership.get(ref);
			if (previous) errors.push(`指标同时属于多个组: ${ref} (${previous}, ${gid})`);
			else membership.set(ref, gid);
		}
	}

	if (requiredGroups === 0) errors.push("缺少 required_correct_understanding 组");
	if (signatureGroups === 0) errors.push("缺少 misconception_signature 组");

	// 每条正确理解指标都必须属于某个正确组，否则它永远不参与判定，
	// 却会让计划看起来覆盖了它。
	for (const id of correctIndicators) {
		if (!membership.has(id)) errors.push(`正确理解指标不属于任何组: ${id}`);
	}

	if (errors.length > 0) return { ok: false, errors };
	return { ok: true, plan: input as unknown as MisconceptionDiagnosticPlan };
}

/**
 * 装配一份计划：服务端写入权威字段，模型提案只提供指标与证据组。
 *
 * 模型提案里即使复述了 `misconception_id` 等字段也不会被采用——调用方传入的
 * 是提案的子集，本函数只读三个数组字段。
 */
export function assembleDiagnosticPlan(input: {
	misconceptionId: string;
	targetDescription: string;
	questionId: string;
	questionVersion: string;
	questionKind: MisconceptionDiagnosticPlan["question_kind"];
	proposal: DiagnosticPlanProposal;
}): unknown {
	return {
		diagnostic_version: DIAGNOSTIC_VERSION,
		misconception_id: input.misconceptionId,
		target_description_snapshot: input.targetDescription,
		question_id: input.questionId,
		question_version: input.questionVersion,
		question_kind: input.questionKind,
		correct_understanding_indicators: input.proposal.correct_understanding_indicators,
		misconception_indicators: input.proposal.misconception_indicators,
		evidence_groups: input.proposal.evidence_groups,
	};
}
