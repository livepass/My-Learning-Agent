# E5.2-B2-B1 诊断契约（生产实现）

## 1. 类型位置

规范类型定义在 `apps/learning-agent/src/memory/learner/types.ts`（E5.2-B2-B1 区块），由
`learning/diagnostic-plan.ts` 与 `learning/diagnostic-derive.ts` 重新导出。这样
`memory ← learning` 的单向依赖保持不变，`storage` 不依赖任何兄弟模块。

```
memory/learner/types.ts          ← 唯一类型归属（无循环）
  ├─ MisconceptionDiagnosticPlan      冻结计划
  ├─ MisconceptionDiagnosis           一次作答的诊断（持久化）
  ├─ PublicMisconceptionDiagnosis     公共投影 {verdict, learner_summary}
  └─ LearningQuestion.diagnostic_plan? / ValidatedLearningAssessment.diagnosis?
learning/diagnostic-plan.ts      ← validateDiagnosticPlan / assembleDiagnosticPlan / 常量
learning/diagnostic-derive.ts    ← 证据资格 / 推导 / 判定 / evaluateDiagnosis
```

## 2. 冻结计划 `MisconceptionDiagnosticPlan`

```ts
{
  diagnostic_version: "d1";
  misconception_id: string;            // 服务端，来自 B1 冻结目标
  target_description_snapshot: string; // 服务端，来自 B1 冻结目标
  question_id: string;                 // 服务端，来自本次签发的题目身份
  question_version: string;
  question_kind: "free_recall" | "application" | "transfer";
  correct_understanding_indicators: DiagnosticIndicator[]; // side = correct_understanding
  misconception_indicators: DiagnosticIndicator[];         // side = misconception
  evidence_groups: DiagnosticEvidenceGroup[];
}
```

- `DiagnosticIndicator = { indicator_id, side, description }`
- `DiagnosticEvidenceGroup = { group_id, purpose, indicator_ids, matching: "any" | "all" }`
- `purpose ∈ { required_correct_understanding, supporting_correct_understanding, misconception_signature }`

**服务端所有权**：模型只能提出三个数组（指标与证据组）。`misconception_id`、
`question_id`、`question_version`、`question_kind`、`target_description_snapshot`
由 `assembleDiagnosticPlan` 写入；提案若自带这些字段，会被 `parsePlanProposal`
的键白名单拒绝（`question-generator.ts`）。

## 3. 运行时校验 `validateDiagnosticPlan(unknown)`

返回 `{ ok: true, plan } | { ok: false, errors: string[] }`，接受 `unknown`，
不做任何类型断言。校验项（`learning/diagnostic-plan.test.ts` 16 例，脚本 A01–A15 15 例）：

| 层级 | 规则 |
|---|---|
| 顶层 | 必须是对象；不得为 `null`/数组/原始值 |
| 顶层键 | 未知键拒绝；`diagnostic_version` 必须为 `"d1"`；身份字段非空且长度受限 |
| 指标 | 未知键拒绝；`indicator_id` 匹配 `^[a-z0-9][a-z0-9_]*$` 且 ≤ 48 字符；不得重复；`side` 必须与所在数组一致；描述非空且 ≤ 400 字符 |
| 数量 | 指标 ≤ 12，组 ≤ 8 |
| 组 | 未知键拒绝；`purpose`、`matching` 闭集；`indicator_ids` 非空、组内不重复、不得悬空、不得跨侧、一个指标只能属于一个组 |
| 结构完整性 | 至少一个 `required_correct_understanding` 组；至少一个 `misconception_signature` 组；每个正确理解指标必须属于某个组 |

## 4. 判定记录 `MisconceptionDiagnosis`

```ts
{
  diagnostic_version: "d1";
  misconception_id; question_id; question_version; attempt_id;
  answer_sha256: string;          // 服务端 createHash("sha256").update(answer,"utf8")
  verdict: "correct_understanding" | "misconception_present"
         | "partial_understanding" | "insufficient_evidence" | "not_assessed";
  judgments: DiagnosticJudgmentRecord[];  // 已资格化，含 provenance
  basis: DiagnosisBasisRecord;            // 见下
  learner_summary: string;                // 服务端固定措辞
}
```

`DiagnosisBasisRecord`：

```ts
{
  signature_satisfied: boolean;
  all_required_satisfied: boolean;
  positive_progress: boolean;
  satisfied_groups: string[];
  unsatisfied_required_groups: string[];
  positive_sources: string[];   // 审计用：哪些正确侧指标产生了正面进展
  conflict_groups: string[];    // §6.4 新增：组内同时有合格支持与合格否定的必要组
  material_conflict: boolean;   // conflict_groups.length > 0
}
```

`material_conflict` 的来源是任务书 §6.4 要求的边界：一个 `any` 必要组由 C1 满足、
同时组内 C2 被合格 `contradicted` 时，不得无条件判 `correct_understanding`。
本轮没有新增生命周期状态，只在既有布尔空间上增加一个由既有资格数据推导出的标记。

## 5. 公共投影

- 题目：`publicQuestion` 不包含 `diagnostic_plan`（`learning/contracts.ts` 既有白名单），
  验证题仍展示 `repair_target.description`（B1 行为，见 `diagnostic-assessment.test.ts`
  「does not leak the plan through the public question projection」）。
- 尝试：`PublicAttemptView.diagnosis = { verdict, learner_summary }`
  （`record-store.ts` `publicAttemptView`），不包含指标 id、证据组、`answer_sha256`、
  `positive_sources`。
- HTTP：`POST /api/sessions/:id/learning/attempts/:attemptId/evaluate` 把诊断作为
  `assessment` 的**兄弟字段**返回（两个独立维度），内容同上。

## 6. 版本与兼容

- `diagnostic_version` 只接受 `"d1"`。读取记录时遇到不支持的版本 → `RECORD_CORRUPT`，
  绝不把它读成「没有计划」（见 `history-and-compatibility.md` H07）。
- 计划可选：普通题、B2-B1 之前的题都没有 `diagnostic_plan`，行为完全不变。
- 有计划的题在评分时必须带回 `diagnostic_observations`，缺失即
  `invalid_assessment`（整次评估失败，走既有重试路径）。
