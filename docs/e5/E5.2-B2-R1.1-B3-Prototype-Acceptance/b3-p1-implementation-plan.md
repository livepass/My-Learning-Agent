# B3-P1 生产实现草案

> 范围：把原型里已验证的「记录证据 + 自动进入 repairing」搬进生产。**本轮不实现**，只给设计与边界。
> 依据：`final-decision.md`（① ② 可释放，③ 只做建议 + 人工确认，④ 阻塞）、`fold-closure.md`、`b3-prototype.md`。
> 原则：单一所有者、单一写入路径；诊断摘要与普通 evidence 走**同一条**事件写入，不新增平行账本。

## 1. 解耦诊断与普通评分（A 类 #1）

**现状**：`answer-service.ts:397-423` 把 `parseAssessmentCandidate`、`validateAssessmentCandidate` 与 `validateDiagnosis` 放在同一个 `try`。任一步抛错，整份评估进入 `evaluation_failed`，`M_PR_02-Q_PR_03-A03` 那条正确、可推导的 `misconception_present` 就是这样被丢掉的（Main 归档：E2 输出被拒，`invalid:Result contradicts rubric judgments`）。

**改法**（最小）：

1. 把 `parseAssessmentCandidate` 留在原 `try`（它是两条路径的共同输入，解析失败时诊断也无从谈起）。
2. 在 `try` 内先算 `diagnosis = scoringQuestion.diagnostic_plan ? validateDiagnosis(...) : undefined`，**单独包一层** `try`：诊断失败只置 `diagnosis_error`，不影响 `assessment`。
3. `validateAssessmentCandidate` 仍在原 `try`：普通评分失败时，把已算出的 `diagnosis` 与 `diagnosis_error` 一起写进 `evaluation_failed` 的 `failure` 旁边（新增字段 `diagnosis`），而不是丢弃。
4. 成功路径保持现有形状：`assessment.diagnosis = diagnosis`。

**验收**：新增一条测试，构造「普通评分拒绝 + 诊断有效」的候选输出，断言 `evaluation_failed` 记录里仍有 `diagnosis.verdict === "misconception_present"`。不改 `validateAssessmentCandidate` 的任何规则。

## 2. 写进学习事件的诊断摘要

**同一事件、同一写入路径**：`buildEvidenceFromAssessment`（`evidence-adapter.ts:37`）已经产出 `LearningEvent`，由 `answer-service.ts:643` 调用、`recordFn` 写入。摘要放在该事件的 `payload` 里，不新增事件类型、不新增文件。

| 摘要字段 | 来源（现有/新增） | 映射到 `B3LedgerEvent` |
|---|---|---|
| `misconception_id` | **现有** `MisconceptionDiagnosis.misconception_id`（`types.ts:440`） | `key.misconception_id` |
| `verdict` | **现有** `.verdict`（`:445`） | `diagnosis.verdict` |
| `question_id` / `question_version` | **现有**（`:441-442`） | `question_id` / `question_version` |
| `attempt_id` | **现有**（`:443`） | `attempt_id` |
| `answer_sha256` | **现有**（`:444`） | `diagnosis.answer_sha256` |
| `plan_misconception_id` / `plan_question_*` | **现有** `attempt.question.diagnostic_plan` | 计划绑定字段 |
| `material_conflict` / `unresolved_contradiction` | **现有** `basis`（`DiagnosisBasisRecord`） | `diagnosis.*` |
| `hint_level` / `answer_revealed` | **现有** `attempt.hints`（`contracts.ts:72` 的 `captureHintSnapshot`） | `hint` |
| `course_id` | **现有** `evidence.course_id`（`types.ts:250`） | `key.course_id` |
| `concept_id` | **现有** `evidence.concept_id` | `key.concept_id` |
| `learner_id` | **现有** `evidence.learner_id` | `key.learner_id` |
| `item_key` | **新增**（见 §3） | `item_key` |
| `seq` | **现有** 事件日志单调序号（`event-log.ts:21`、`LearningEvent.seq`） | `seq` |
| `event_id` | **现有** `LearningEvent.event_id` | `event_id` |
| `payload_digest` | **新增**：服务端对上述字段做 sha256（对应原型 D1） | `payload_digest` |

不写：引文明文、指标判定明细、作答原文。`judgments` 已经保存在 attempt 记录里（`record-store.ts`），事件只带摘要。

## 3. 生产题目内容指纹

**现状**：`LearningQuestion` 没有题干指纹；`generation.fingerprint`（`types.ts:530`）是**请求**身份，不是题目内容身份——同一请求重试得到同一题，但不同请求生成的同源题指纹不同。

**来源**：在 `question-service.ts` 的 `toLearningQuestion(...)`（`:406`）里计算，写入新字段 `content_fingerprint`：

```
sha256(normalise(prompt))   // 去首尾空白、折叠连续空白、统一全角/半角标点
```

**写入点**：只在这里写一次，与题目同一提交；不回填旧题（旧题 `content_fingerprint` 缺失 → `item_key = null` → P2 第二条 fail-closed，与原型一致）。

**读取点**：`evidence-adapter.ts` 构造摘要时，从 `attempt.question.content_fingerprint` 读；缺失则写 `null`。

**为什么必须是服务端算**：客户端提供的指纹可以被伪造，而「不同 item」是 `resolved` 的必要条件。

## 4. 状态推进函数与投影钩子

**新增专用函数**（`state-engine.ts`），**不复用** `applyEvidenceToLinkedMisconception`（`:264`）：

```ts
export function applyDiagnosisTransition(
  profile: LearnerProfile,
  item: { key: MisconceptionKey; event: B3LedgerEvent; seq: number },
): boolean
```

实现为对**该 key 的历史事件**做 `deriveMisconceptionState` 的等价折叠（生产侧读事件日志，不读原型模块），只写 `status` 与周期所需的派生字段。与现有函数的分工：

| 证据类型 | 谁推进状态 |
|---|---|
| 普通 evidence（无诊断摘要） | `applyEvidenceToLinkedMisconception`（现状不变） |
| **有诊断摘要**的 evidence | `applyDiagnosisTransition`；`applyEvidenceToLinkedMisconception` **跳过**该 evidence 的状态部分（仍可追加 `evidence_ids`） |

跳过条件写在该函数入口：`if (evidence.metadata?.diagnosis) { push evidence_id; return changed; }`。这样「同一误区既有普通证据又有诊断证据」时，只有一个写入者改状态。

**投影钩子**：`projection.ts:259` 的 `applyEvidenceTransitions` 已经按 `seq` 升序遍历 `{ evidence, seq }`。在这里分流：带诊断摘要的走 `applyDiagnosisTransition`，其余走原函数。`resetDerivedFields`（`:171-175`）重置误区状态时，诊断派生的状态与普通证据派生的状态一样被重置为 `active`，人工状态（`item.manual?.status`）保留——与现状一致。

**幂等**：`applyDiagnosisTransition` 从「该 key 的完整事件序列」推导，而不是增量打补丁；重复调用同一事件序列得到同一结果（原型 P2 已验证 1,750 次）。

## 5. 开关设计（按 F5 分批释放）

一个配置项，三个值，默认最保守：

| 值 | 行为 | 对应能力 |
|---|---|---|
| `off`（默认） | 只写诊断摘要，不推进状态 | ① |
| `repairing` | 摘要 + `eligible_independent_positive` → `repairing` | ① ② |
| `suggest` | 在 `repairing` 基础上，P2 满足时**不写 `resolved`**，只产出 `proposed_status` 供人工确认 | ① ② ③（人工确认） |

`resolved` 自动写入**没有开关值**：在复核入口打开（④ 的前置条件 1）并有真实纵向数据前不提供该选项。

## 6. 测试清单（把原型的性质测试搬进生产）

| 原型测试 | 生产对应 |
|---|---|
| P1 排列不变 | 打乱事件数组顺序，投影结果不变 |
| P2 重放幂等 | 同一事件重复写入（`dedupe_key` 命中）只计一次 |
| P2b 更早副本 | 同 `event_id` 不同内容 → 拒绝写入并记录完整性错误 |
| P3 外来身份 | 另一 learner / course / concept / misconception 的事件不影响本记录 |
| P4 单调性 | 追加一条合格独立正确不降低状态 |
| P5 前缀等价 | 增量投影与全量重放对同一前缀给出一致状态 |
| D1 冻结 | 完整性错误后状态停在错误 seq 之前，后续事件不推进 |
| D2 人工状态 | `PATCH .../misconceptions/:id` 写 `status` 后，更早证据不再改状态，周期清空 |
| D3 resolved 稳定 | 已 `resolved` 的记录收到合格独立正确，状态不变 |
| D4 引导证据 | `hint_level > 0` 的正确不进入 `repairing` |

另外三条生产特有：诊断摘要与普通评分解耦（§1 验收）、`content_fingerprint` 缺失时 P2 fail-closed、开关 `off` 时状态零变化。
