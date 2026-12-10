# S01 / S02 缺陷复现

复现脚本：`scripts/e52-b2b2-reproduce.mts`。在修正前的 `f822884` 上运行，产物在
`assets/reproduction-before/`；修正后用同一脚本重跑，产物在
`assets/reproduction-after/`。

## S01 — 评分 Provider 与最终诊断读取不同的冻结题目副本

**复现方式**：用真实 `LearningRecordStore` 创建正式验证题并保存作答，然后在独立
临时目录篡改 `attempt.question`（评分侧读到的那份），保留 `questions[]` 不变。

**修正前实际行为**（`assets/reproduction-before/S01-summary-before.json`）：

| 编号 | 篡改 | 读回 | 评分 | Provider 看到 | 最终 verdict | 持久化 |
|---|---|---|---|---|---|---|
| S01-02 | 指标 description 不同 | 接受 | **200** | 计划 A | `misconception_present` | `evaluated` |
| S01-03 | 组 `matching` 不同 | 接受 | **200** | 计划 A | `partial_understanding` | `evaluated` |
| S01-04 | 组成员不同 | 接受 | **200** | 计划 A | `correct_understanding` | `evaluated` |
| S01-06 | 两份各自合法但绑定不同误区 | 接受 | **200** | 计划 A | `misconception_present` | `evaluated` |
| S01-09 | rubric 权重不同 | 接受 | **200** | 计划 A | `misconception_present` | `evaluated` |
| S01-10 | 参考答案不同 | 接受 | **200** | 计划 A | `misconception_present` | `evaluated` |

**缺陷位置**：`answer-service.ts` 的 `evaluateAttempt`：

```ts
const question = questionFor(existing, attempt.question_id, attempt.question_version); // questions[]
const prompt = buildScoringPrompt({ question, ... });                                 // provider sees A
const diagnosis = validateDiagnosis(attempt, ...);                                    // derives from B
```

两份副本各自通过内部校验（`validateQuestionDiagnosticBinding` 只看单份内部一致），
所以「Provider 依据计划 A 观察、服务端依据计划 B 推导」会成功保存。

S01-02/03/04 正是任务书点名的「两份记录均通过内部校验、Provider 与推导来源不一致」
的情形，全部复现。S01-05/07/08 在修正前也以 422 失败，但那是各自的内部校验（指标
集合、计划缺失）触发，不是副本一致性检查；修正后它们在 Provider 调用前即被拒绝。

**修正后**（`assets/reproduction-after/S01-summary-after.json`）：S01-02…S01-11
全部 `409 learning_state_invalid`，`provider_calls = 0`，attempt 保持 `answer_saved`；
S01-01（两份一致）与 S01-12（普通题两份都无计划）正常评分。

## S02 — 禁止携带 quote 的观察接受空字符串

**复现方式**：12 个逐指标变体，经真实 `evaluateDiagnosis` 入口；另选 S02-02 与
S02-04 走服务链路。

**修正前**（`assets/reproduction-before/S02-cases-before.json`）：

| 编号 | 输入 | 修正前 | 修正后 |
|---|---|---|---|
| S02-01 | not_observed 无 quote | 接受 | 接受 |
| S02-02 | not_observed, `quote: ""` | **接受** | `NOT_OBSERVED_WITH_QUOTE` |
| S02-03 | not_observed, `quote: "   "` | **接受** | `NOT_OBSERVED_WITH_QUOTE` |
| S02-04 | paraphrase, `quote: ""` | **接受** | `INVALID_FORM` |
| S02-05 | inference, `quote: ""` | **接受** | `INVALID_FORM` |
| S02-06 | paraphrase, `quote: "  "` | **接受** | `INVALID_FORM` |
| S02-07 | verbatim_quote, `quote: ""` | 拒绝 | `INVALID_FORM` |
| S02-08 | verbatim_quote, `quote: "   "` | 拒绝 | `INVALID_FORM` |
| S02-09 | 合法原文引文 | 接受 | 接受 |
| S02-10 | 不存在的引文 | 接受（降级） | 接受（降级） |
| S02-11 | 超长引文 | 接受（降级） | 接受（降级） |
| S02-12 | 非法 quote 类型 | 拒绝 | `MALFORMED_OUTPUT` |

**缺陷位置**：`diagnostic-derive.ts` 用 `quote` 的**真值**判断是否携带引文：

```ts
const quote = typeof item.quote === "string" ? item.quote.trim() : "";
if (form !== "not_observed" || quote) { ... }   // "" and "   " look like "no quote"
```

**修正**：改为对象自有属性存在性检查 `Object.prototype.hasOwnProperty.call(item, "quote")`；
paraphrase / inference 同样按字段存在性拒绝。verbatim_quote 的纯空白引文仍为格式错误。

**HTTP 层**（`assets/reproduction-before/S02-http-before.json` 与
`assets/reproduction-after/S02-http-after.json`）：

| 编号 | 修正前 | 修正后 |
|---|---|---|
| S02-02 | 200，`correct_understanding`，诊断已持久化 | 422 `invalid_assessment`，`evaluation_failed`，作答保留，无诊断 |
| S02-04 | 200，`partial_understanding`，诊断已持久化 | 422 `invalid_assessment`，`evaluation_failed`，作答保留，无诊断 |

## 无法复现的项

无。两个缺陷都在修正前代码上以确定性输入复现，原始输出已保存。
