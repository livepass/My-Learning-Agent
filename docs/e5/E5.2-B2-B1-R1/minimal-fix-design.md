# 最小修正设计

本轮只做三处收敛，不新增诊断算法、不新增 Provider 调用、不新增持久化写入路径。

## 1. F01：一个服务端推导量

`deriveDiagnosis` 新增：

```ts
incomplete_signature_support: boolean
incomplete_signature_groups: string[]
```

计算：对每个 `purpose === "misconception_signature"` 的组，若 `groupSatisfied` 为假，
且组内存在 `judgment === "supported" && provenance === "qualified"` 的成员，记入
`incomplete_signature_groups`。

不计入：未分配给 signature 组的误区指标、`weak`、`semantic_paraphrase`、
`model_inference`、`not_observed`、引文不在作答中的降级观察。

判定阶梯改为：

```
R2  signature                                  → misconception_present
R3  ¬signature ∧ all_required ∧ ¬conflict ∧ ¬incomplete → correct_understanding
R4  ¬R3 ∧ positive                             → partial_understanding
R5  其余                                        → insufficient_evidence
```

为什么不是别的方案：

- 没有新增「语义矛盾」判定或第二次模型审核——那会突破「一次评分调用」。
- 没有把 `contradicted` 的语义扩展到 signature 侧——签名组成员本来就只表达
  `supported`，没有「误区被否定」的语义。
- 没有新增生命周期状态：`partial_understanding` 是既有四态之一。

## 2. F02：闭合白名单与类型检查

`qualifyDiagnosticJudgments` 的逐指标对象只允许四个字段：

```ts
const RAW_JUDGMENT_KEYS = new Set(["indicator_id", "judgment", "form", "quote"]);
```

顺序：

1. `provenance` / `verdict` 命中专用拒绝码（保留既有语义，便于跨轮对照）。
2. 其余未知字段 → `MALFORMED_OUTPUT`。
3. `quote` 存在但不是字符串 → `MALFORMED_OUTPUT`（不再归一成空串）。
4. 原有枚举、身份、重复、缺失、form/judgment 组合检查不变。
5. 来源资格不足（不存在、超长）仍降级为 `not_observed`。

格式错误走 `invalid_assessment`（评分整体受控失败）；来源不足仍按冻结规则降级。

## 3. F03：两条共享校验

`contracts.ts`：

```ts
validateQuestionDiagnosticBinding(question) // 计划 ↔ 题目 ↔ 验证目标
validateDiagnosisBinding(attempt, diagnosis) // 诊断 ↔ 作答 ↔ 答案哈希
```

使用点：

| 边界 | 位置 | 失败结果 |
|---|---|---|
| 题目提交 | `question-service.ts` 步骤 6b | 422 `diagnostic_plan_mismatch`，不写题目 |
| 记录读回 | `record-store.ts` `validateRecord` | `RECORD_CORRUPT` |
| 评分快照 | `answer-service.ts` `evaluateAttempt` | 409 `learning_state_invalid`，不进入评分 |

为什么是共享函数：生成服务、记录读取、评分路径原来各自维护一份规则，已经在
`question_kind` 与目标描述快照上漂移。收敛成一个函数后，三条边界不可能再分叉。

## 4. Prompt 语义区分（§4.2）

- 出题 Prompt 增加两条：指标要区分「明确否认关键正确理解」与「没有采用另一种正确
  解法」；需要多个指标同时出现才构成完整证据时，放进同一个 `matching=all` 组。
- 评分 Prompt 增加四条判断口径：另一种合法说法未被使用不算否认；只有明确断言关键
  正确理解不成立才算 `contradicted`；关键组部分支持时如实给出 `supported` 与
  `not_observed`，不要凑齐；每条观察只写四个字段。

模型仍然不能声明 `material_conflict`、`incomplete_signature_support` 或任何 verdict。

## 5. 不做的事

- 不实现 B3 证据资格或状态推进。
- 不新增诊断置信度数值。
- 不修改 B1 权威、普通 rubric、掌握度、推荐。
- 不迁移历史记录、不补造历史诊断。
