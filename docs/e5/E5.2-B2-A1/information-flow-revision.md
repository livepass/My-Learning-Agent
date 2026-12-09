# 信息流修正（T09 配套）

B2-A 的 `information-flow-design.md` 画了 14 条边（E1–E14），每条九字段。本轮契约变化会影响其中五条边。本文件只记录**变化**，不重画全部边。

---

## 1. 受影响的边

| 边 | B2-A 内容 | 本轮变化 |
| --- | --- | --- |
| E2（目标 → 生成 Prompt） | 只注入 `repair_target.description` 截断 400 字符 | **不变**：生成 Prompt 仍只放描述；计划是**输出**，不是输入 |
| E3（生成回复 → 计划） | 计划含 `required_evidence: string[]` | **变**：计划含 `evidence_groups` + `target_description_snapshot` |
| E5（题目冻结） | `commitQuestion` 写入 `repair_target` | **变**：同时写入 `diagnostic_plan`，且 `question_id` / `version` / `kind` 由服务端覆盖 |
| E9（评分回复 → 诊断） | 模型给 `verdict` + `judgments`，服务端重算比对 | **变**：模型**只给 `judgments`**；`verdict` 只由服务端推导 |
| E10（诊断 → 持久化） | `assessment.diagnosis` | **变**：增加 `attempt_id` / `answer_sha256` 绑定与 `basis` |
| E11（诊断 → B3 接口） | 携带 `misconception_id` / `diagnostic_version` | 不变 |
| E12（公开投影） | `{verdict, learner_summary}` | 不变 |

---

## 2. E3：生成回复 → 计划（修订）

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `learning/question-generator.ts` 的生成回复 |
| 目标模块 | `learning/diagnostic-plan.ts` 的 `validatePlan` |
| 输入信息 | 模型产出的计划候选（指标、证据组） |
| 输出信息 | 校验后的 `MisconceptionDiagnosticPlan` |
| 连接理由 | 计划必须由模型提案（只有模型能写出针对具体题目的观察点），但结构由服务端保证 |
| 其他候选 | 固定模板（D 方案）——已否决：误区是动态的，模板无法覆盖 |
| 安全边界 | 模型不能决定 `misconception_id` / `question_id` / `version` / `kind` / `target_description_snapshot`；这五项由服务端覆盖 |
| 冻结位置 | 随 `commitQuestion` 冻结 |
| 验证方法 | `validatePlan` 单测 + 本轮原型 `X-plan-*` 用例 |

**变化点**：`required_evidence: string[]` 被 `evidence_groups` 取代。原因是前者无法表达“哪些必须满足、哪些可替代”，也无法表达“关键误区证据”。

---

## 3. E9：评分回复 → 诊断（修订）

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `learning/scoring.ts` 的 `parseAssessmentCandidate` |
| 目标模块 | `learning/diagnostic-derive.ts` 的 `qualifyJudgments` → `derive` → `verdictFromDerived` |
| 输入信息 | 模型给出的 `judgments[]`（每条：`indicator_id` / `judgment` / `form` / `quote?`） |
| 输出信息 | `verdict` + 带 `provenance` 的 `judgments[]` + `basis` |
| 连接理由 | 模型只负责“观察”，不负责“结论”。这是 L14 Table 1 的直接教训：让模型直接给总评不可靠 |
| 其他候选 | 模型给 `verdict`、服务端比对——B2-A 的做法。已否决：比对只能发现不一致，不能保证一致时是对的 |
| 安全边界 | 模型自报 `verdict` 若存在且与推导不一致 → 整份拒绝；`provenance` 只由服务端写 |
| 冻结位置 | 诊断随 assessment 冻结 |
| 验证方法 | 本轮 64 种判定向量 + D17 八种引文情形 |

**变化点**：

1. 模型不再需要输出 `verdict`。这**减少**了模型输出，但**增加**了 `form` 与 `quote` 字段。
2. 新增 `provenance`，由服务端写入。
3. 新增 `basis`，记录三个布尔量与组满足情况，便于复核。

---

## 4. E10：诊断 → 持久化（修订）

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `learning/answer-service.ts` |
| 目标模块 | `learning/record-store.ts` 的 `completeEvaluation` |
| 输入信息 | 推导后的 `MisconceptionDiagnosis` |
| 输出信息 | `ValidatedLearningAssessment.diagnosis`；重评时追加到 `attempt.diagnoses[]` |
| 连接理由 | 单一写入路径：与现有 assessment 写入同一处，不新增平行写入者 |
| 其他候选 | 单独的诊断写入方法——已否决：会造成同一文件两条写入路径（违反 AGENTS.md 的单一写入路径原则） |
| 安全边界 | `answer_sha256` 由服务端计算，用于证明“这份诊断对应这份作答” |
| 冻结位置 | 随 assessment 冻结 |
| 验证方法 | 重评后首次诊断仍在；并发写入测试 |

---

## 5. 数据流图（修订版）

```text
① B1 冻结误区目标（已实现）
      LearningQuestion.repair_target
        ↓
② 生成 Prompt（不变）
      <<<MISCONCEPTION 块，只放 description
        ↓
③ 生成回复（变）
      题目 + diagnostic_plan{ indicators, evidence_groups }
        ↓
④ 计划校验（新增）
      validatePlan：结构 + 身份 + 版本 + 题型
        ↓
⑤ 冻结题目（已实现，变）
      commitQuestion 同时写 repair_target 与 diagnostic_plan
        ↓
⑥ 作答（已实现）
      commitAttempt，answer 逐字冻结
        ↓
⑦ 评分 Prompt（变）
      四段不变 + <<<DIAGNOSTIC_PLAN 分区（仅带计划的题）
        ↓
⑧ 评分回复（变）
      { result, feedback, criteria, judgments[] }   ← 不再有 verdict
        ↓
⑨ 诊断推导（新增）
      qualifyJudgments → derive → verdictFromDerived
        ↓
⑩ 持久化（变）
      assessment.diagnosis（含 attempt 绑定与 basis）
        ↓
⑪ B3 接口（预留）
      只暴露 misconception_id / diagnostic_version / verdict
```

**与 B2-A 的关键差异**：第 ⑧ 步模型输出里没有 `verdict`；第 ⑨ 步是唯一的 verdict 来源。

---

## 6. 三个仍然存在的信息丢失点

1. **计划语义质量在 ④ 之后不可再校验。** 一旦冻结，错误计划会一直用到题目退役。这是 `diagnostic-plan-quality.md` 的核心风险。
2. **引文语义在 ⑨ 不可校验。** 子串校验只证明来源（D17-2 已证明）。
3. **普通评分与诊断的“不一致”在 ⑩ 只标记、不裁决。** 这是设计选择，不是丢失；但下游必须知道 `inconsistent` 标记的存在。

---

## 7. 与 B2-A 信息流文档的关系

B2-A 的 `information-flow-design.md` 保留作为历史记录。本文件只覆盖变化的边；未提及的边（E1、E4、E6、E7、E8、E13、E14）与 B2-A 相同。
