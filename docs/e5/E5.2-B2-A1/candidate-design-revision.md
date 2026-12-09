# B+C 方案重新评估（T10）

B2-A 的 `candidate-comparison.md` 已经比较过 A/B/C 三个候选，结论是“C 的冻结结构 + B 的评分分离”。本轮修正契约后，逐项重新回答规范 T10 的 14 个问题。

**结论先行：B+C 的架构不变；变的是契约内部的判定规则、证据组与资格规则。没有新的调用，也没有新的状态机。**

---

## 1. 是否需要生成时同时产出题目与诊断计划

**是，仍然是同一次生成调用。**

理由：

1. 计划必须与题目绑定（`question_id` / `question_version` / `question_kind` 由服务端写入），跨调用生成会让绑定关系变复杂。
2. 计划需要在出题时确定标准，避免评分阶段“看到答案后定标准”（B2-A `candidate-comparison.md` §4.3）。
3. 增加一次调用会改变成本模型与失败面，本轮不允许。

代价与 B2-A 相同：生成回复变长，`maxTokens` 可能需要上调。新增的字段（`evidence_groups`、`target_description_snapshot`）比 B2-A 的 `required_evidence: string[]` 更大，因此**这个代价比 B2-A 预估的更高**。必须在实现阶段实测。

---

## 2. 是否需要独立审核诊断计划

**本轮不引入独立调用审核。**

`diagnostic-plan-quality.md` §3.2 的结论：A（一次生成）+ 第三层测试 + 人工复核，不引入 B（独立审核）。理由：

- 审查者也是模型，收益不确定；
- 增加成本与裁决复杂度；
- 第三层测试能部分发现错误计划。

**但这不是说计划质量有保证。** 语义正确性仍需人工复核与真实模型验证。

---

## 3. 是否能够保持一次出题调用

**能。** 计划随生成回复一起产出，服务端校验后与题目一起冻结。

---

## 4. 是否能够保持一次评分调用

**能。** 诊断观察与普通评分同属一次评分回复。服务端从 `judgments` 推导 verdict，不需要第二次调用。

**但评分回复的规模明显变大**：普通评分已有 `result / feedback / unknown_reason / criteria[]`，诊断新增 `judgments[]`（每指标一条，带 `quote`）。`maxTokens: 2_000` 很可能不够。这是实现阶段必须实测的第一项。

---

## 5. 普通题目是否完全不受影响

**是，三层门控不变**：

1. **入口**：`question-service.ts:222-227` 强制普通请求不携带 `repair_target`，普通题不生成计划。
2. **评分**：诊断分区只在 `question.diagnostic_plan` 存在时加入。
3. **断言**：单测比较普通题的评分 Prompt 与基线**逐字节相同**（与 E04 同法）。

本轮新增一条：**普通题的评分输出 schema 不变**。诊断子对象是可选键，普通题不产生它。

---

## 6. 历史误区题目是否兼容

| 情形 | 行为 |
| --- | --- |
| 有 `repair_target`，无计划 | `verdict: "not_assessed"`；评分 Prompt 不变；不产生 `judgments` |
| 有计划，但计划版本是旧版 | 按旧版本解释；不回溯重算 |

**`not_assessed` 是新枚举值，必须与 `insufficient_evidence` 明确区分。**

---

## 7. 历史普通题目是否兼容

**完全兼容。** 无 `repair_target` → 不进入诊断路径。评分 Prompt、输出 schema、持久化字段全部不变。

---

## 8. 重评分是否保留原诊断

**保留。** 重评追加一份新诊断，不覆盖首次。`attempt.answer` 不可变（`types.ts:455`），因此重评的事实基础不变；计划版本固定，因此标准不变。

**与 B2-A 的差异**：本轮新增 `attempt_id` + `answer_sha256` 绑定，使“这份诊断对应哪份作答”可校验，而不是靠位置推断。

---

## 9. 是否需要修改公开 API

**需要，但只增加一个可选字段。**

| 端点 | 变化 |
| --- | --- |
| `GET /sessions/:id`（公开投影） | 作答的 assessment 增加可选的 `{verdict, learner_summary}` |
| 其他端点 | 不变 |

公开投影必须**白名单**：只暴露 `verdict` 与 `learner_summary`，不暴露 `judgments`、`basis`、`quote`、指标 id、内部枚举。

---

## 10. 是否需要修改前端

**需要，但只是展示两个独立结果。**

- 普通评分结果与诊断结果**分开呈现**，不能合成一句“综合得分 0.5，诊断：误区仍存在”。
- 按 `design.md`：复用共享组件与语义 token，不手写样式，light/dark 两套主题都要验证。
- 本轮**不设计**具体文案与布局。

---

## 11. 哪些字段需要服务端推导

| 字段 | 推导方式 |
| --- | --- |
| `verdict` | 从 `judgments` 按五级阶梯推导 |
| `provenance`（每条判定） | 从 `form` + 引文校验推导 |
| `basis.*` | 从证据组满足情况推导 |
| `misconception_id` | 从 `repair_target` 写入 |
| `question_id` / `question_version` / `question_kind` | 从冻结题目写入 |
| `attempt_id` / `answer_sha256` | 从当前 attempt 写入 |
| `diagnostic_version` | 服务端常量 |

---

## 12. 哪些字段不能信任模型

| 字段 | 原因 |
| --- | --- |
| `misconception_id` | 模型可能写错或编造；不一致即拒绝 |
| `verdict` | 模型直接给总评不可靠（L14 Table 1）；只接受推导结果 |
| `provenance` | 资格由服务端判定，不由模型声明 |
| `quote` 的真实性 | 必须子串校验 |
| 指标是否“真的对应误区” | 结构校验无法判断；需人工复核 |

---

## 13. 是否需要新的 Provider Token 预算

**需要重新评估，但本轮不定值。**

| 调用 | B2-A 预估 | 本轮变化 |
| --- | --- | --- |
| 生成 | `maxTokens: 4_096` 可能需上调 | **更高**：`evidence_groups` 比 `required_evidence: string[]` 大 |
| 评分 | `maxTokens: 2_000` 可能需上调 | **更高**：`judgments[]` 每指标带引文 |

**不凭估算定值。** 实现阶段必须用真实题目与作答测量。

---

## 14. 如何验证计划语义质量

分三层（`diagnostic-plan-quality.md` §2）：

1. **结构**：服务端自动校验（本轮已实现）。
2. **语义关联**：人工复核（本轮不做自动化）。
3. **区分能力**：确定性测试（本轮 D11–D17 是部分实现）+ 真实模型验证。

**不允许**仅凭 JSON 校验声称计划语义正确。

---

## 15. 与 B2-A 方案的差异汇总

| 项 | B2-A | 本轮 | 影响 |
| --- | --- | --- | --- |
| 架构 | C 冻结 + B 分离 | 不变 | 无 |
| 调用次数 | 1 生成 + 1 评分 | 不变 | 无 |
| 计划字段 | `required_evidence: string[]` | `evidence_groups` | 生成回复更大 |
| 判定规则 | 四条谓词（重叠） | 五级阶梯（互斥） | 服务端逻辑更明确 |
| 引文规则 | `verbatim \| paraphrase` 二值 | 四形式 + 服务端资格 | 评分回复更大 |
| verdict 来源 | 模型给 + 服务端比对 | 只服务端推导 | 模型输出更小（不需要 verdict） |
| 持久化 | `diagnosis?` | `diagnosis?` + attempt 绑定 | 字段更多 |
| 公开投影 | `{verdict, learner_summary}` | 不变 | 无 |
| 前端 | 分开呈现 | 不变 | 无 |

**唯一实质变化**：契约内部更严格，模型输出更多（judgments 带引文与形式），服务端校验更多。**架构、调用次数、模块边界都没变。**

---

## 16. 生产修改范围（最小）

与 B2-A `implementation-plan.md` §5 基本一致，但有三处需要强调：

| 模块 | 修改 | 本轮新增要求 |
| --- | --- | --- |
| `question-generator.ts` | 生成输出 schema 增加计划字段 | 计划字段更多，`maxTokens` 必须实测 |
| `question-service.ts` | 校验并冻结计划 | 新增 `target_description_snapshot` 与题目绑定 |
| `contracts.ts` | 诊断校验 | 新增 `validatePlan` / `qualifyJudgments` / `derive` |
| `scoring.ts` | Prompt 分区 + 解析诊断子对象 | 输出 schema 增加 `judgments` |
| `answer-service.ts` | 装配诊断 | 新增 attempt 绑定与推导 |
| `record-store.ts` | 可选字段 | 重评追加不覆盖 |
| `types.ts` | 类型 | `diagnosis?` + `diagnoses[]` |
| `sessions.ts` | 公开投影 | 白名单只加两个字段 |

**明确不改**：`evidence-adapter.ts`、`state-engine.ts`、`repair-target.ts`、`evidence.ts`、误区生命周期、掌握度/置信度/稳定性算法。

---

## 17. 未验证的部分

1. **`maxTokens` 是否够用**：未实测。
2. **生成回复变大后的失败率**：未实测。
3. **一次评分调用产出两份结果是否稳定**：未实测。这是 B2-A 就列为风险的第一项，本轮仍未解决。
4. **公开投影加字段是否影响现有前端**：未检查（本轮不改前端）。
