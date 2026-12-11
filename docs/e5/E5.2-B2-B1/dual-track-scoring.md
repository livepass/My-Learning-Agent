# E5.2-B2-B1 双轨评分

## 1. 一次调用、两个维度

评分仍然只有**一次 Provider 调用**（`answer-service.ts` 第 327 行
`deps.complete({ prompt, maxTokens: 2_000, timeoutMs: 60_000 })`），没有多智能体、
投票或独立复核。

- 普通维度：`result` / `score` / `feedback` / `criteria` —— 逻辑完全未改。
- 诊断维度：`diagnostic_observations.judgments` —— 同一回复里的另一个字段。

两个维度由服务端分别验证：`validateAssessmentCandidate`（既有）与
`validateDiagnosis`（新增）。诊断**不会**回写 `result`/`score`，普通评分也
**不会**被诊断影响。

## 2. Prompt 结构

`buildScoringPrompt` 只在题目带 `diagnostic_plan` 时插入 `## 专项诊断观察`
段与 `<<<DIAGNOSTIC_PLAN … DIAGNOSTIC_PLAN>>>` 围栏，位置在 `<<<QUESTION`
之前。普通题的 Prompt 与 B2-B1 之前**逐字节相同**（脚本 D 的
`scoring_prompts` 比较；`docs/e5/E5.2-B2-A1` 记录的普通题模板）。

该段要求模型：

1. 每个指标恰好一条观察；
2. `supported`/`contradicted` 必须用 `verbatim_quote` 且引文逐字摘自本次作答（≤200 字）；
3. 无法逐字摘录时用 `semantic_paraphrase` / `model_inference`，不带引文；
4. `not_observed` 不带引文；
5. 不得把教师讲解、参考答案或自身推断当作学习者证据；
6. 不得自行给出结论或填写 `provenance`。

## 3. 输出解析

`parseAssessmentCandidate(raw, question)`：

- 普通题允许键：`result` / `feedback` / `unknown_reason` / `criteria`（不变）。
- 带计划题额外允许 `diagnostic_observations`，且要求其形状为
  `{ judgments: unknown[] }`，其余键拒绝（`scoring.ts` 尾部）。
- 带计划的题**必须**提供 `diagnostic_observations`；缺失时 `validateDiagnosis`
  抛出 `invalid_assessment`，整次评估进入 `evaluation_failed`。

## 4. 诊断顺序（§7）

`evaluateDiagnosis({ plan, answer, raw })`（`learning/diagnostic-derive.ts`）严格执行：

```
解析 raw
  → 绑定 attempt / 冻结题目（调用方已保证：plan 来自 attempt.question）
  → 校验指标身份（未知 / 重复 / 缺失 / 侧别）
  → 校验证据形式（闭集）
  → 引文子串校验 answer.includes(quote)（§6.5）
  → 资格化（qualified / weak / none）
  → 组满足（any / all）
  → signature
  → material_conflict（§6.4）
  → positive_progress（§6.3）
  → 服务端 verdict
```

任何一步失败都返回 `{ ok: false, code, detail }`，由 `validateDiagnosis` 转成
`LearningContractError("invalid_assessment", …)`，再由 `evaluateAttempt` 的既有
catch 记录为 `evaluation_failed`（`answer-service.ts` 第 394–415 行）。

## 5. 判定阶梯

| 级别 | 条件 | 结论 |
|---|---|---|
| R2 | `signature_satisfied` | `misconception_present` |
| R3 | `all_required_satisfied && !material_conflict` | `correct_understanding` |
| R4 | 非 R3 且 `positive_progress` | `partial_understanding` |
| R5 | 其余 | `insufficient_evidence` |

每一级显式否定前一级条件，R5 是前四级的补集；R3 与 R4 由「R3 条件的否定」互斥，
R4 与 R5 由 `positive_progress` 互斥。布尔空间穷举（16 组合）见
`assets/decision-tables/boolean-space.json`，计数：
`insufficient_evidence 3 / partial_understanding 3 / correct_understanding 2 /
misconception_present 8`。

## 6. §6.3 正面证据规则（R1 冻结，本轮保持）

`positive_progress` 只由以下全部满足的观察产生：

- `side === "correct_understanding"`
- `judgment === "supported"`
- `provenance === "qualified"`
- 该指标所属组为 `required_correct_understanding` 或 `supporting_correct_understanding`

误区侧任何 `supported` 都不产生正面进展；正确侧 `contradicted` 也不计入。
`basis.positive_sources` 记录来源，供审计（实验 C10/C11 与
`diagnostic-derive.test.ts`「never lets a misconception-side indicator appear in positive_sources」）。

## 7. §6.4 实质性矛盾保护（本轮新增边界）

**来源**：任务书 §6.4。一个 `required` 的 `any` 组若由 C1 满足、同时组内 C2 被
合格 `contradicted`，组「满足」但成员之间存在实质否定，不得无条件判
`correct_understanding`。

**实现**：`deriveDiagnosis` 在必要组满足时检查
`groupHasQualifiedContradiction`，记录 `conflict_groups`，并令
`material_conflict = conflict_groups.length > 0`。`verdictFromBasis` 的 R3 条件
变为 `all_required_satisfied && !material_conflict`。

**约束遵守**：

- 只增加一个由既有资格数据推导的布尔量，**没有新增生命周期状态**；
- 决策表已更新（`decision-tables.md`）；
- 互斥性重新证明（布尔空间穷举，见上）；
- R1 场景 R01–R08 无回归（`diagnostic-derive.test.ts` 全部通过）；
- 弱证据（`semantic_paraphrase`）的否定**不**构成实质矛盾（实验 C09）；
- 矛盾时 signature 仍优先（实验 C08）。

## 8. §6.5 引文资格

`qualifyDiagnosticJudgments` 使用 `answer.includes(quote)`。不合格时**降级**为
`not_observed`（不是拒绝整份输出），并记录 `qualification` 文本。超长引文同样降级。

## 9. §6.6 能力边界（D17-2，保持）

子串校验只证明「引文来自这份作答」，**不证明「引文支持这个判断」**。模型把引文
读反时，服务端无法发现。本轮没有引入任何机制声称能验证语义支持关系。

## 10. 可观测性（§19 预留）

生产代码**不记录**完整作答、完整 Prompt 或 Provider 原始输出。可观测的部分是：

- 诊断记录本身（`verdict` / `judgments` / `basis` / `answer_sha256`）持久化在
  attempt 中；
- 调用次数（每次评估一次）；
- Prompt 字符数、`maxTokens`、超时由实验脚本在**临时目录**捕获
  （`assets/provider-input/*-calls.json`），不进入生产日志。

E0/E1/E2 真实模型实验本轮未执行；不得声称 E2 优于 E0/E1。
