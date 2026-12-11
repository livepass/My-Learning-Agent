# 最小生产实现方案（T10 落地）

本文件是 B2 最小实现的提案。**本轮不写生产代码**，不创建 PR，不改 `main`。所有模块名、函数名都是建议，需在实现评审时确认。

---

## 1. 机制

**冻结诊断计划 + 普通评分与专项诊断分离。**

```text
出题时：repair_target（B1 已冻结，不动）
          ↓ 同一次生成调用内产出
        MisconceptionDiagnosticPlan（模型提案，服务端校验，随题目冻结）
评分时：普通 rubric 评分（完全不变）  ‖  按冻结计划产出结构化观察（新增）
          ↓
        服务端从观察推导 verdict（不接受模型自报）
          ↓
        两个结果并存、独立校验、独立持久化、互不覆盖
          ↓
        B2 到此为止；B3 做证据资格
```

---

## 2. 修改清单（14 项）

| # | 模块 | 修改 | 风险 |
| --- | --- | --- | --- |
| 1 | `learning/diagnostic-plan.ts`（新增） | 计划类型 + `validatePlan` | 纯函数，低 |
| 2 | `learning/diagnostic-derive.ts`（新增） | `qualifyJudgments` + `derive` + `verdictFromDerived` | 纯函数，低 |
| 3 | `learning/question-generator.ts` | 生成输出 schema 增加计划字段 | 生成回复变长，`maxTokens` 需实测 |
| 4 | `learning/question-service.ts` | 计划校验 + 写入 `LearningQuestion` | 需与 `revalidateRepairTarget` 同一次重校验 |
| 5 | `memory/learner/types.ts` | `LearningQuestion.diagnostic_plan?`；`ValidatedLearningAssessment.diagnosis?`；`LearningAttempt.diagnoses[]` | 类型扩散面较大 |
| 6 | `learning/scoring.ts` | `<<<DIAGNOSTIC_PLAN` 分区；解析诊断子对象 | 普通题 Prompt 必须逐字节不变 |
| 7 | `learning/contracts.ts` | 诊断校验（调用 #1/#2 的纯函数） | 与现有 `validateAssessmentCandidate` 同构 |
| 8 | `learning/answer-service.ts` | 装配诊断、写入 assessment | 与 `completeEvaluation` 的覆盖语义冲突（见 §7） |
| 9 | `learning/record-store.ts` | 可选字段；重评追加不覆盖 | 不新增写入方法 |
| 10 | `server/routes/sessions.ts` | 公开投影 `{verdict, learner_summary}` | 不得泄露内部字段 |
| 11 | `web/src/api/learning.ts` | 类型 | 低 |
| 12 | `web/src/react/.../PracticeQuestionCard.tsx` | 分开展示两个结果 | 遵循 `design.md`，两套主题 |
| 13 | 测试（与源码同目录） | 见 §9 | 中 |
| 14 | 文档 | 契约实现说明 | 低 |

**明确不改**：`memory/learner/evidence-adapter.ts`、`memory/learner/state-engine.ts`、`learning/repair-target.ts`、`memory/learner/evidence.ts`。

---

## 3. 契约（实现输入）

见 `diagnostic-contract-final.md`。核心类型：

```ts
interface MisconceptionDiagnosticPlan { /* §1 */ }
interface DiagnosticIndicator { /* §1.1 */ }
interface DiagnosticEvidenceGroup { /* §1.2 */ }
interface MisconceptionDiagnosis { /* §2 */ }
interface DiagnosticJudgment { /* §2.2 */ }
interface DiagnosisBasis { /* §2.3 */ }
type MisconceptionDiagnosisVerdict = /* 四态 + not_assessed */;
```

判定规则见 `diagnostic-decision-rules.md`，证据组语义见 `required-evidence-contract.md`，资格规则见 `evidence-provenance-contract.md`。

---

## 4. 出题与评分如何连接

```text
resolveRepairTarget (repair-target.ts:98)
    ↓ MisconceptionRepairTarget
generateQuestion (question-generator.ts)
    ├── buildQuestionPrompt（现有 <<<MISCONCEPTION 块，不改）
    └── 回复含 diagnostic_plan 字段 → validatePlan
            ├── 结构校验（悬空引用、重复 id、跨组、侧别、上限）
            ├── misconception_id 必须 === repair_target.misconception_id
            ├── question_id / question_version / question_kind 由服务端覆盖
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
    ├── parseAssessmentCandidate → {result, feedback, criteria, diagnosis_raw?}
    ├── validateAssessmentCandidate（现有，重算 result/score）
    └── validateDiagnosis（新增）
            ├── qualifyJudgments（引文校验 + 资格）
            ├── derive（组满足 + 三个布尔量）
            ├── verdictFromDerived（五级阶梯）
            └── 模型自报 verdict 若存在且不一致 → 拒绝
            ↓
        completeEvaluation → assessment.diagnosis
```

---

## 5. 为什么选择它

| 理由 | 对应缺陷（`docs/e5/E5.2-B2-A/existing-assessment-audit.md` §4） |
| --- | --- |
| 诊断标准必须在出题时确定 | 缺陷 1：评分链不知道在验证哪条误区 |
| 诊断必须与分数分离 | 缺陷 2：正确输出 + 错误解释只能折分不能命名 |
| 诊断必须有闭合结构 | 缺陷 3：评分回复契约没有诊断字段（E05 三形态全 422） |
| 诊断结果不得直接改状态 | `evidence-adapter.ts:31` 要求 6 + `state-engine.ts:269` 的入口保护 |

---

## 6. 使用的成熟方法思想

| 思想 | 来源（A1 全文复核） | 落到本方案 |
| --- | --- | --- |
| 诊断是显式证据论证，要排除替代解释 | L10 全文，行 806–808、1676–1678 | 必要组 / 辅助组 / signature 组三分 |
| 结论与理由必须联合判定 | L07 全文，p.994–995 | `correct_understanding` 要求必要组全部满足 |
| 答对 ≠ 理解；答错 ≠ 误区 | L07 全文 p.994；L06 摘要 | 混合证据判 `misconception_present`；`contradicted` 不计正面证据 |
| 总判断不能直接问模型 | L14 全文，Table 1 | verdict 只由服务端推导 |
| 人类标注有分歧 | L14 全文，p.13814 | 验证计划双人标注 + 歧义单列 |
| 工具按目的选 | L07 全文，p.999–1000 | 计划绑定 `question_kind` |

**证据等级**：L10/L07/L14 为全文；L06 为摘要。没有一篇是“LLM 诊断指定误区”的研究。

---

## 7. 可直接复用的模块

| 模块 | 复用方式 |
| --- | --- |
| `learning/question-generator.ts` | Prompt 分区模式、`extractJsonObject`、`boundedText`、闭合白名单 |
| `learning/scoring.ts` | `buildScoringPrompt` 分区结构、`parseAssessmentCandidate` 闭合 schema |
| `learning/contracts.ts` | “模型给观察、服务端推结论”模式（`validateAssessmentCandidate` 重算 `result`） |
| `learning/record-store.ts` | `commitQuestion` 冻结语义与 `runExclusive` 串行写入 |
| `memory/learner/types.ts` | `MisconceptionRepairTarget` 原样作为身份来源 |
| `memory/learner/misconception-identity.ts` | `createMisconceptionId` 用于身份复算 |
| `server/routes/sessions.ts` | 公开投影白名单模式 |

---

## 8. 持久化与重评

| 情形 | 行为 |
| --- | --- |
| 首次评分 | `assessment.diagnosis = {…}` |
| 重评 | 追加到 `attempt.diagnoses[]`，首次保留 |
| 重评结果不同 | 两份并存，不覆盖 |
| 历史题目无计划 | `verdict: "not_assessed"`，无 `judgments` |

**并发安全**：诊断写入只走 `completeEvaluation` 这一条路径（与现有 assessment 写入同路径），不新增平行写入者。

---

## 9. 确定性测试

| 测试组 | 覆盖 | 对应本轮原型 |
| --- | --- | --- |
| 计划校验 | 空指标、重复 id、悬空引用、跨组、侧别、上限、身份不一致 | `validatePlan` + `X-plan-*` |
| 证据资格 | 八种引文情形 | `qualifyJudgments` + D17 |
| verdict 推导 | 8 种布尔组合 + 64 种判定向量 | `verdictFromDerived` + G06 |
| 混合证据 | 正确 + 误区同时存在 | D14 |
| 必要组不足 | 只有辅助正确证据 | D13 |
| 否认误区 | `contradicted` 不推进 | D15 |
| 非法输入 | 九类拒绝 + 两类降级 | `X-*` |
| 普通题不变 | 评分 Prompt 逐字节比较 | 与 E04 同法 |
| 历史题目兼容 | 无计划 → `not_assessed` | `X-historical-no-plan` |
| 持久化 | 重评后首次诊断仍在 | 新增 |
| 公开投影 | 响应键白名单 | 新增 |

**原型代码可以直接迁移**为生产纯函数（`diagnostic-plan.ts` / `diagnostic-derive.ts`），但必须补测试到生产测试目录。

---

## 10. 真实模型验证

按 `real-model-evaluation-plan.md`：48 条人工标注样本、E0/E1/E2 三组、分类指标 + 过程指标 + 两条红线指标、题目质量与计划质量分开评。**本轮不执行。**

---

## 11. 为 B3 预留接口

只做两件事：

1. `MisconceptionDiagnosis` 携带 `misconception_id` 与 `diagnostic_version`，使 B3 能按误区与版本筛选。
2. 诊断可从 `attempt.diagnoses[]` 读出，B3 无需回查题目。

**不做**：不改 `buildEvidenceFromAssessment`，不新增资格判断函数，不定义阈值。

---

## 12. 明确不在最小实现范围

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

## 13. 实现顺序

1. 契约与纯函数（#1/#2）+ 全部确定性测试。
2. 生成侧接入（schema + 校验 + 冻结）+ 回归测试。
3. 评分侧接入（分区 + 解析 + 校验）+ 普通题逐字节断言。
4. 持久化（`diagnosis` 字段 + 重评追加）+ 历史兼容测试。
5. 公开投影 + 前端展示（按 `design.md`）。
6. 真实模型验证。
7. 只有在第 6 步之后，才讨论是否进入 B3。

第 1–5 步都不触碰 `evidence-adapter.ts` 与 `state-engine.ts`，可用 `git diff --stat` 证明。

---

## 14. 必须先实测的三件事

| # | 问题 | 为什么必须先测 |
| --- | --- | --- |
| 1 | 生成回复加上 `evidence_groups` 后 `maxTokens` 是否够 | 不够则整题作废率上升 |
| 2 | 评分回复加上 `judgments[]` + 引文后 `maxTokens` 是否够 | 不够则诊断不可用 |
| 3 | 一次评分调用产出两份结果是否稳定 | B2-A 列为第一风险，本轮仍未解决 |

这三项不是设计问题，是成本与稳定性问题；只能在真实模型上测。
