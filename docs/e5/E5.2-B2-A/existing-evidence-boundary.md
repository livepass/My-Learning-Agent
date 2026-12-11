# 现有证据边界审查（T03 续，G05 / G06 / G21）

本文件审查“一次作答如何变成学习证据、如何进入误区状态机”，并把 B2 与 B3 的职责边界固定在代码事实上。它回答的不是“评分准不准”，而是“现有证据层能不能承载一次误区诊断”。

审查对象为基线 `4c21b7e`。符号定位见 `assets/source-trace/evidence-chain.txt`。

---

## 1. 证据链的五个环节

```text
作答提交
  ↓ LearningAttemptSubmission（无分数、无版本、无提示声明）
LearningAttempt.answer（逐字冻结）
  ↓ captureHintSnapshot（同一题、序号 ≤ exposure_sequence 的曝光）
LearningHintSnapshot {through_sequence, exposure_ids, hint_level, answer_revealed}
  ↓ buildScoringPrompt → Provider → parseAssessmentCandidate → validateAssessmentCandidate
ValidatedLearningAssessment {result, score, feedback, criteria, hints, model, ...}
  ↓ buildEvidenceFromAssessment
LearningEvidence {concept_id, kind, result, score, hint_level, evaluator, evaluator_confidence}
  ↓ recordEvidence → recordProfileProjected
L1 知识状态投影 + applyEvidenceToLinkedMisconception
```

每个环节的字段来源都是**服务端可信数据**，除了 `result/feedback/criteria` 三项来自模型且被闭合 schema 校验。这一点是现有设计的优点，B2 必须保留。

---

## 2. 环节级审查

### 2.1 作答快照

`LearningAttemptSubmission`（`memory/learner/types.ts:416`）的注释明确：提交里没有分数、模型版本或提示声明。这意味着学习者**无法自报**“我用了提示”或“我会了”。提示只能由服务端曝光记录推断。

`LearningAttempt.answer` 注释：“Exact answer, including whitespace; immutable after acceptance.”（`types.ts:455-464`）。作答原文是可追溯的（A14），但**没有引文级结构**。

### 2.2 提示快照

`captureHintSnapshot`（`contracts.ts:68-80`）：

```ts
const relevant = history.filter(item => sameQuestion && item.sequence <= throughSequence);
const level = Math.max(...relevant.map(...));
return { through_sequence, exposure_ids, hint_level: level, answer_revealed: level === 3 };
```

三条隐含规则值得记录，因为 B2 的“独立性”判断要依赖它们：

1. **只统计同一道题**——换题后的提示不计入。这是对的。
2. **以 `checkpoint.exposure_sequence` 为截断点**——提交后发生的曝光不会追溯影响已有 attempt。
3. **等级取最大值**——看过答案（3）就永远不可能被当作低提示。

**但生产侧没有曝光写入者**（A11）。因此第 2 节的整个机制在 web 练习路径上是空转的：`through_sequence` 恒为 0，`hint_level` 恒为 0。

这不是“机制错误”，是“机制未接入”。B2 若把“提示辅助必须降低诊断资格”写进契约，必须同时说明：**当前版本无法产生提示，所以这条规则在真实流量上不会被触发，直到曝光写入被实现。** 不得把它写成“已验证的保护”。

### 2.3 证据类型映射

```ts
if (hints.answer_revealed || hints.hint_level === 3) kind = "exposure";
else if (hints.hint_level > 0) kind = "guided_recall";
else kind = question.kind;
```

`evidence-adapter.ts:58-68`。这是**保守策略**：看答案后即使答对，也只记为曝光（权重 0），不提升掌握度。设计意图正确。

缺陷在于它只读 `question.kind`，不读 `question.repair_target`。一道针对 M1 的验证题，如果学习者独立作答，记录的 `kind` 是 `application`（如果生成模型给了这个 kind），与普通应用题无差别（A17）。

### 2.4 证据事件

`createLearningEvidenceEvent`（`evidence-adapter.ts:91-100`）写入：

```ts
{ kind, result, score, hint_level, evaluator: "rubric", evaluator_confidence: RUBRIC_EVALUATION_CONFIDENCE }
```

文件头的六条要求里有两条与 B2 直接相关：

- 要求 3：“unknown without fabricated score”——`unknown` 不编造分数（已实现，`evidence-adapter.ts:70-77`）。
- 要求 6：“Omits `delay_seconds`, `transfer_distance`, `learner_confidence`, `misconception_id` without verified sources.”（`:31`）

**要求 6 是当前系统的核心自我保护：没有可信来源，就不写 `misconception_id`。** 本轮不应移除它，而应定义“什么才算可信来源”——这正是 B2 契约要回答的问题。当前答案：没有任何来源满足条件，所以永远不写。

### 2.5 误区状态机

```ts
export function applyEvidenceToLinkedMisconception(profile, evidence, options = {}): boolean {
    if (!evidence.misconception_id) return false;
    ...
}
```

`state-engine.ts:264-269`。函数注释：

> A misconception is not cleared merely because the same concept was used. Only an explicitly linked, reliable repair check moves it out of the active blocker state. A later linked failure reactivates it.

这是 B2 的**正确设计前提**，应原样继承。状态转移规则（`state-engine.ts:283-293`）：

| 条件 | 结果 |
| --- | --- |
| `result` 为 `incorrect` 或 `partial` | `active` |
| `correct` + `isRetrieval` + `hint_level ≤ 1` + `evaluator_confidence ≥ 0.7` + `evidenceWeight ≥ 0.25` | `repairing` |
| 其他 | 不变 |
| 任何情况 | **`resolved` 从不设置** |

实验验证（`contract-level/e03-misconception-linkage.json`）：不提供 id → 不变；提供 id 且条件满足 → `repairing`；阈值未被本轮修改。

**注意一个容易误读的地方**：`partial` 会让误区回到 `active`。如果 B2 把“部分理解”映射为 `partial` 并附带 `misconception_id`，那么一次“部分理解”的诊断会**强化**误区存在状态，而不是降低它。这在语义上是合理的（部分理解 ≠ 误区消失），但必须在契约里写明，否则实现者可能把 `partial_understanding` 当作“介于两者之间”的温和状态。

---

## 3. B2 / B3 边界

规范 §11.5 给出的目标链：

```text
B2 专项诊断结果
        ↓
B3 证据资格审查
        ↓
可信具体误区修复证据
        ↓
现有状态推进机制
```

现有代码里，这条链的第 2、3 环完全不存在，第 4 环存在但有前置条件（`misconception_id`）。

因此 B2 的边界应当写成：

| 层 | 归属 | 本轮产出 | 允许写入的东西 |
| --- | --- | --- | --- |
| 诊断判定 | B2 | 设计契约 + 最小实现建议 | `MisconceptionDiagnosis`（本次作答支持的判断） |
| 证据资格 | B3 | **不设计具体规则**，只预留接口 | 无 |
| 误区状态 | 现有 `state-engine` | 不改 | 无（本轮） |
| 掌握度/置信/稳定 | 现有 `state-engine` | 不改 | 无（本轮） |

三条硬边界：

1. **`correct_understanding` ≠ `resolved`。** 前者是“本次作答支持正确理解”，后者是画像里的长期生命周期状态，且当前代码从不设置它。B2 输出不得被直接映射为 `resolved`。
2. **`misconception_present` 必须有实际表现依据。** 不能因为“这道题是针对 M1 的、学习者答错了”就推断 M1 存在——学习者可能因为完全无关的原因答错（E02 用例：答错但错在别的机制上，结果 `incorrect 0`，与 M1 复现无法区分）。
3. **模型输出不得直接改状态。** 当前靠“证据不带 id”拦住；B2 之后应靠“B3 资格层决定是否附加 id”拦住，而不是靠字段缺失这种隐式保护。

---

## 4. 现有证据层能表达 / 不能表达的东西

| 认知状态 | 现有证据能否表达 | 依据 |
| --- | --- | --- |
| 完全正确且解释正确 | 能（`correct` + 满分） | D01 |
| 输出正确、解释错误 | 只能折分（`partial`） | D02 |
| 输出错误、机制正确 | 能（若 rubric 分条） | 未直接测，rubric 结构允许 |
| 输出错误、机制也错（且是目标误区） | 只能记 `incorrect`，不命名误区 | D06 |
| 输出错误、错在别处 | 只能记 `incorrect`，与上一条无法区分 | D07 / E02 |
| 只给输出、无解释 | 被压成 `partial`，不是“证据不足” | D09 |
| 复述提示内容 | 被压成 `partial`（生产无提示时同 D09） | D10 |
| 明确表达目标误区 | 无结构化表达 | D06 |
| 明确纠正目标误区 | 无结构化表达 | D01 |

这张表就是 B2 存在的理由：**前四行里，凡是涉及“哪条误区”的，现有证据层都不能表达。**

---

## 5. 与规范 G05 / G06 / G21 的对应

- **G05（作答快照及提示机制已审查）**：完成。快照冻结正确、截断正确、等级取最大正确；缺陷是生产无曝光写入者，已作为缺陷 3 记录（`existing-assessment-audit.md` §4）。
- **G06（学习证据适配器及 B3 边界已审查）**：完成。适配器六条要求逐条核对；B3 边界在 §3 固定为“只预留接口，不设计规则”。
- **G21（B2 与 B3 职责边界明确）**：完成，见 §3 的表格与三条硬边界。

需要如实标注的未验证项：**“提示会诱导虚高”在当前版本不可复现**，因为生产无提示。它是风险而非缺陷，写入 `risk-register.md`。
