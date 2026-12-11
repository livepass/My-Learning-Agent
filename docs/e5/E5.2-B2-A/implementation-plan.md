# 下一阶段最小生产实现建议（T12）

本文件是 B2 最小实现的提案。**本轮不写生产代码**，不创建 PR，不改 `main`。以下所有模块名、函数名都是建议，需在实现评审时确认。

---

## 1. 选择的诊断机制

**冻结诊断计划 + 与普通评分分离的结构化诊断。**

```text
出题时：repair_target（B1 已冻结，不动）
          ↓ 同一次生成调用内产出
        MisconceptionDiagnosticPlan（模型提案，服务端校验，随题目冻结）
评分时：普通 rubric 评分（完全不变）  ‖  按冻结计划产出结构化诊断（新增）
          ↓
        两个结果并存、独立校验、独立持久化、互不覆盖
          ↓
        B2 到此为止；B3 做证据资格
```

## 2. 为什么选择它

| 理由 | 对应缺陷（`existing-assessment-audit.md` §4） |
| --- | --- |
| 诊断标准必须在出题时确定，否则评分阶段会“看到答案后定标准” | 缺陷 1：评分链不知道在验证哪条误区 |
| 诊断必须与分数分离，否则“输出对 + 解释错”只能折分 | 缺陷 2：正确输出 + 错误解释只能折分不能命名 |
| 诊断必须有闭合结构，否则信息只存在于 feedback 自由文本 | 缺陷 3：评分回复契约没有诊断字段（E05 三形态全 422） |
| 诊断结果不得直接改状态 | `evidence-adapter.ts` 要求 6 + `state-engine.ts:269` 的入口保护 |

候选 A（扩展现有 rubric）已在 `candidate-comparison.md` §4.2 否决：它正好复现上述三个缺陷。候选 B 单独使用的问题是可冻结性（§4.3）。最终方案是 C 的冻结结构 + B 的评分分离，两者分工而非叠加。

## 3. 使用的成熟方法思想

| 思想 | 来源（`literature-review.md`） | 落到本方案 |
| --- | --- | --- |
| 诊断输入是具体误区，不是知识点 | L02 摘要 | 计划绑定 `repair_target.misconception_id` |
| 结论层 + 理由层 | L03/L04/L05 摘要 | 指标分 correct / misconception 两侧 |
| 答错 ≠ 误区存在，需要第二信号 | L06 摘要 | `misconception_present` 要求 misconception 侧 supported + 引文 |
| 未观察到 ≠ 不存在 | L05 摘要 | `not_observed` 三态之一 |
| 诊断是显式证据论证 | L09/L10 摘要 | 计划（evidence 侧）+ 验证题（task 侧）+ 逐指标判定 |
| 闭合表单输出 | L13 摘要 | 诊断子对象闭合 schema |
| 分维度独立判定 | L14 摘要 | 逐 indicator 判定，不由模型给总 verdict |
| 不承诺精度，必须实测 | L03/L12/L13 摘要 | §12 验证计划；本轮未做真实模型实测（`acceptance-matrix.md` §2） |

## 4. 可直接复用的模块

| 模块 | 复用方式 |
| --- | --- |
| `learning/question-generator.ts` | 复用 Prompt 分区模式、`extractJsonObject`、`boundedText`、闭合白名单手法 |
| `learning/scoring.ts` | 复用 `buildScoringPrompt` 的分区结构、`parseAssessmentCandidate` 的闭合 schema 手法 |
| `learning/contracts.ts` | 复用 `validateAssessmentCandidate` 的“模型给观察、服务端推结论”模式 |
| `learning/record-store.ts` | 复用 `commitQuestion` 的冻结语义与 `runExclusive` 串行写入；不新增写入方法 |
| `memory/learner/types.ts` | `MisconceptionRepairTarget` 原样作为身份来源 |
| `memory/learner/evidence.ts` | `evidenceWeight` 等权重不动 |
| `server/routes/sessions.ts` | 复用公开投影的白名单模式 |

## 5. 需要修改的模块

| 模块 | 修改 | 风险 |
| --- | --- | --- |
| `learning/question-generator.ts` | 生成输出 schema 增加计划字段；新增计划校验 | 生成回复变长，`maxTokens` 需评估 |
| `learning/question-service.ts` | 把校验后的计划写入 `LearningQuestion`（与 `repair_target` 同批） | 需与 `revalidateRepairTarget` 同一次重校验 |
| `memory/learner/types.ts` | `LearningQuestion.diagnostic_plan?`；`ValidatedLearningAssessment.diagnosis?`；`LearningAttempt` 的诊断历史 | 类型扩散面较大 |
| `learning/scoring.ts` | 新增 `<<<DIAGNOSTIC_PLAN` 分区；解析诊断子对象 | 普通题 Prompt 必须逐字节不变 |
| `learning/answer-service.ts` | 校验诊断、写入 assessment | 与 `completeEvaluation` 的覆盖语义冲突（R11） |
| `server/routes/sessions.ts` | 公开投影增加 `{verdict, learner_summary}` | 不得泄露内部字段 |
| `web/src/api/learning.ts` + `PracticeQuestionCard.tsx` | 展示诊断 | 遵循 `design.md`，两套主题 |

**明确不改**：`memory/learner/evidence-adapter.ts`、`memory/learner/state-engine.ts`、`learning/repair-target.ts`、`memory/learner/evidence.ts`。

## 6. 需要扩展的数据契约

```ts
// 新增（建议路径 learning/diagnostic-plan.ts）
interface MisconceptionDiagnosticPlan { /* 见 diagnostic-contract-design.md §2.2 */ }
interface DiagnosticIndicator { /* §2.1 */ }
interface DiagnosticJudgment { /* §2.4 */ }
interface MisconceptionDiagnosis { /* §2.3 */ }
type MisconceptionDiagnosisVerdict = /* 四态 + not_assessed */;

// 扩展（memory/learner/types.ts）
interface LearningQuestion {
	// ...现有字段
	diagnostic_plan?: MisconceptionDiagnosticPlan; // 可选，历史题目没有
}
interface ValidatedLearningAssessment {
	// ...现有字段
	diagnosis?: MisconceptionDiagnosis; // 可选，普通题为空
}
interface LearningAttempt {
	// ...现有字段
	diagnoses?: MisconceptionDiagnosis[]; // 重评追加，至少保留首次
}
```

`diagnostic_version: "d1"` 与 `target_version: 1` 分开：前者是计划形态，后者是误区身份形态。

## 7. 出题与评分如何连接

```text
resolveRepairTarget (repair-target.ts:98)
    ↓ MisconceptionRepairTarget
generateQuestion (question-generator.ts)
    ├── buildQuestionPrompt（现有 <<<MISCONCEPTION 块，不改）
    └── 回复含 diagnostic_plan 字段 → validateDiagnosticPlan
            ├── misconception_id 必须 === repair_target.misconception_id
            ├── 指标非空、id 唯一、required_evidence 引用有效
            └── 失败 → 整次生成失败（与题目校验同等严格）
    ↓
revalidateRepairTarget（现有，question-service.ts:355-368）
    ↓
commitQuestion → LearningQuestion{ repair_target, diagnostic_plan }
```

```text
commitAttempt → LearningAttempt{ answer, hints, question }
    ↓
evaluateAttempt (answer-service.ts)
    ├── questionFor(...) → 冻结的 question（含计划）
    ├── buildScoringPrompt({question, answer})
    │       ├── 现有四段（不变）
    │       └── 若有计划：新增 <<<DIAGNOSTIC_PLAN 分区
    ├── parseAssessmentCandidate → {result, feedback, criteria, diagnosis?}
    ├── validateAssessmentCandidate（现有，重算 result/score）
    └── validateDiagnosis（新增，重算 verdict + 引文校验）
            ↓
        completeEvaluation → assessment.diagnosis
```

## 8. 是否增加 Provider 调用次数

**不增加。** 计划随生成调用、诊断随评分调用。

代价：生成 `maxTokens` 4 096 与评分 2 000 都可能需要上调；Prompt 变长；一次回复要过两套校验，失败面变大。这些必须在实现阶段用实测确定，不能凭估算定值。

## 9. 如何保证普通题目不受影响

三层门控：

1. **入口**：`question-service.ts:222-227` 已强制普通请求不带 `repair_target`，普通题不生成计划。
2. **评分**：诊断分区只在 `question.diagnostic_plan` 存在时加入。
3. **断言**：单测比较普通题的评分 Prompt 与基线**逐字节相同**（与 E04 同法）。

## 10. 如何兼容历史题目

| 情形 | 行为 |
| --- | --- |
| 无 `repair_target` | 普通路径，不变 |
| 有 `repair_target` 但无计划 | `verdict: "not_assessed"`；不改评分 Prompt；不产生诊断字段 |
| 有计划 | 正常诊断 |

`not_assessed` 是新枚举值，必须与 `insufficient_evidence` 明确区分：前者是“没有标准”，后者是“有标准但证据不够”。

## 11. 如何实施确定性测试

| 测试 | 覆盖 |
| --- | --- |
| 计划校验单测 | 空指标、重复 id、`required_evidence` 悬空引用、身份不一致、字段越界 |
| 诊断解析单测 | 缺键、多键、`not_observed` 带引文、引文不在作答中、`indicator_id` 越界 |
| verdict 重算单测 | `diagnostic-contract-design.md` §4 的十种组合 |
| 普通题不变断言 | 评分 Prompt 逐字节比较 |
| 历史题目兼容 | 用本轮 `record-snapshots/` 的真实记录（无计划）跑评分 |
| 持久化 | 重评后首次诊断仍在 |
| 公开投影 | 响应键白名单 |

## 12. 如何验证真实模型效果

按 `real-model-evaluation-plan.md`：48 条人工标注样本、E0/E1/E2 三组、四类指标 + 红线指标、题目质量与评分质量分开评。**本轮不执行。**

## 13. 如何为 B3 预留接口

只做两件事：

1. `MisconceptionDiagnosis` 携带 `misconception_id`（服务端写入）与 `diagnostic_version`，使 B3 能按误区与版本筛选。
2. 诊断结果可从 `attempt.progress`（或 `diagnoses[]`）读出，B3 无需回查题目。

**不做**：不改 `buildEvidenceFromAssessment`，不新增资格判断函数，不定义阈值。

## 14. 明确不在最小实现范围

1. 曝光写入者（exposure writer）——独立缺陷，不属于 B2。
2. B3 证据资格规则、阈值、多题一致性。
3. 误区状态机的任何改动（`repairing` / `resolved`）。
4. 掌握度、置信度、稳定性算法。
5. 推荐策略。
6. 领域专用验证器（代码执行、公式解析）。
7. 诊断置信度/概率数字。
8. 计划或诊断的多模型投票、校准网络。
9. UI 的具体文案与布局（只要求两个结果分开呈现）。
10. 参考答案正确性校验。

---

## 15. 调用时序（最小实现）

```text
Client            question-service      question-generator      record-store
  │ POST /questions      │                       │                    │
  ├─────────────────────>│                       │                    │
  │                      ├─ resolveRepairTarget ─┤                    │
  │                      ├─ generateQuestion ────>│                    │
  │                      │                       ├─ buildQuestionPrompt (含 MISCONCEPTION)
  │                      │                       ├─ Provider ────────>│
  │                      │                       ├─ parseGeneratedQuestion
  │                      │                       ├─ validateDiagnosticPlan
  │                      │<── question + plan ───┤                    │
  │                      ├─ revalidateRepairTarget                    │
  │                      ├─ commitQuestion ──────────────────────────>│
  │<── publicQuestion ───┤                       │                    │
```

```text
Client            answer-service        scoring           record-store   state-engine
  │ POST /evaluate       │                  │                  │             │
  ├─────────────────────>│                  │                  │             │
  │                      ├─ beginEvaluation ──────────────────>│             │
  │                      ├─ buildScoringPrompt (四段 + 计划) ──>│             │
  │                      ├─ Provider ───────>│                  │             │
  │                      ├─ parseAssessmentCandidate            │             │
  │                      ├─ validateAssessmentCandidate         │             │
  │                      ├─ validateDiagnosis (verdict 重算 + 引文校验)        │
  │                      ├─ completeEvaluation ─────────────────>│             │
  │<── assessment(+diagnosis) ─┤                  │                  │             │
  │                      ├─ (finalize) buildEvidenceFromAssessment ───────────>│
  │                      │        ※ 本轮不改：仍不带 misconception_id           │
```

---

## 16. 实现顺序建议

1. 契约与纯函数（`diagnostic-plan.ts`、`diagnostic-validate.ts`）+ 全部确定性测试。
2. 生成侧接入（schema + 校验 + 冻结）+ 回归测试。
3. 评分侧接入（分区 + 解析 + 校验）+ 普通题逐字节断言。
4. 持久化（`diagnosis` 字段 + 重评追加）+ 历史兼容测试。
5. 公开投影 + 前端展示（按 `design.md`）。
6. 真实模型验证（§12）。
7. 只有在第 6 步之后，才讨论是否进入 B3。

第 1–5 步都不触碰 `evidence-adapter.ts` 与 `state-engine.ts`，可用 `git diff --stat` 证明。
