# 现有评分机制审查（T03，A01–A18）

本文件回答规范 §6.3 的 A01–A18。结论分四档标注：**已实现** / **部分实现** / **未实现** / **证据不足**。每条结论附实际代码位置，以及来自 `assets/diagnostic-experiments/` 的确定性实验证据。

审查对象为基线 `4c21b7e`。符号定位原文见 `assets/source-trace/scoring-chain.txt` 与 `assets/source-trace/evidence-chain.txt`。

---

## 1. 结论速览

| 编号 | 问题 | 结论 |
| --- | --- | --- |
| A01 | 当前有哪些总体作答评价状态？ | 已实现（4 态） |
| A02 | 各 rubric 条目有哪些评分状态？ | 已实现（4 态） |
| A03 | 总体分数如何计算？ | 已实现（冻结权重加权） |
| A04 | unknown 如何处理？ | 已实现（有明确语义，但由模型触发） |
| A05 | 当前评分 Prompt 是否读取冻结 `repair_target`？ | **未实现**（完全不读） |
| A06 | 评分模型是否明确知道本次需要验证的具体误区？ | **未实现** |
| A07 | 是否能够区分输出正确但解释错误？ | 部分实现（依赖 rubric 是否恰好分条） |
| A08 | 是否能够识别指定误区的明确表达？ | **未实现**（无结构化判定，仅自由文本） |
| A09 | 是否能够区分未表达误区与已纠正误区？ | **未实现** |
| A10 | 是否能够判断回答信息不足？ | 部分实现（有 `unknown`，但无服务端规则） |
| A11 | 是否能够读取及使用提示曝光信息？ | 部分实现（契约具备，生产无写入者） |
| A12 | 是否存在正式诊断置信度？ | **未实现** |
| A13 | 当前置信度是校准结果还是启发式常量？ | 启发式常量 |
| A14 | 是否能够追踪诊断结果对应的作答原文？ | 部分实现（可定位到 attempt，不能定位到引文） |
| A15 | 重新评分是否会覆盖原始评价记录？ | **是，会覆盖** |
| A16 | 模型输出能否直接改变误区身份或状态？ | 不能（闭合 schema + 证据不携带 id） |
| A17 | 普通作答证据与专项误区诊断之间如何区分？ | **未实现**（数据层无区分） |
| A18 | 当前评分结果如何传递至前端及学习画像？ | 已实现（但无诊断字段） |

一句话概括：**评分链能稳定回答“这份作答在冻结 rubric 上得几分”，但不知道“这道题本来在验证哪条误区”，因此它产生的是普通掌握度证据，不是误区诊断。**

---

## 2. A01–A18 逐项

### A01 当前有哪些总体作答评价状态？ — 已实现

四态闭合集合：

```ts
export type EvidenceResult = "correct" | "partial" | "incorrect" | "unknown";
```

`memory/learner/types.ts:238`。评分候选同样只允许这四态，且 `result` **不由模型决定**：服务端从 rubric 判定重新推导（见 A03）。

测试：`scoring.test.ts:74`（拒绝未知 judgment 或 result）。

### A02 各 rubric 条目有哪些评分状态？ — 已实现

```ts
export type LearningCriterionJudgment = "met" | "partially_met" | "not_met" | "unknown";
```

`memory/learner/types.ts:423`。校验在 `contracts.ts:109`：

```ts
const judgments: LearningCriterionJudgment[] = ["met", "partially_met", "not_met", "unknown"];
if (!judgments.includes(item.judgment as LearningCriterionJudgment)) throw ...
```

每个条目还强制携带 `explanation`（上限 4,000 字符，`contracts.ts:113`）。

### A03 总体分数如何计算？ — 已实现

服务端从 rubric 权重重算，模型不能给分：

```ts
const totalWeight = rubric.reduce((sum, item) => sum + item.weight, 0);
const score = result === "unknown" ? undefined : rubric.reduce((sum, item, index) => {
    const judgment = ordered[index].judgment;
    return sum + (item.weight / totalWeight) * (judgment === "met" ? 1 : judgment === "partially_met" ? 0.5 : 0);
}, 0);
```

`contracts.ts:124-129`。`result` 也在服务端重推（`contracts.ts:118-120`）：

```ts
const result = ordered.some(item => item.judgment === "unknown") ? "unknown"
    : ordered.every(item => item.judgment === "met") ? "correct"
        : ordered.every(item => item.judgment === "not_met") ? "incorrect" : "partial";
if (candidate.result !== result) throw new LearningContractError(code, "Result contradicts rubric judgments");
```

实验可复核：D01 三条 `met` → `1`；D02 `[met, not_met, met]` → `0.5`；D04 `[not_met, not_met, met]`（权重 1/2/1）→ `0.25`；D05 `[met, partially_met, met]` → `0.75`。全部与公式一致（`record-snapshots/*.record.json`）。

**这个分数是“rubric 覆盖度”，不是“误区是否修复”。** 两者在 D02 上直接分叉：输出完全正确、机制解释明确错误，仍得 `0.5`。

### A04 unknown 如何处理？ — 已实现

链路一致：

1. 任一条目 `unknown` → 总体 `unknown`（`contracts.ts:118`）。
2. `unknown` 时 `score` 置为 `undefined`，且 `unknown_reason` 必填；非 `unknown` 时出现 `unknown_reason` 反而报错（`contracts.ts:121-123`）。
3. 证据适配器再次清空分数（`evidence-adapter.ts:70-77`）。
4. 状态投影中 `resultValue` 对 `unknown` 返回 `undefined`，该条证据不参与掌握度更新（`state-engine.ts:23-30`，`state-engine.ts:141-143`）。

限制：是否使用 `unknown` 完全由模型决定，服务端只校验一致性，没有任何“作答信息不足”的判定规则。实验 D09（只给输出、无任何解释）得到 `partial 0.25` 而不是 `unknown`——见 A10。

### A05 当前评分 Prompt 是否读取冻结 `repair_target`？ — 未实现

`buildScoringPrompt` 的签名只有两个输入：

```ts
export function buildScoringPrompt(input: { question: LearningQuestion; answer: string }): string
```

`scoring.ts:68`。调用处同样只传这两项：

```ts
const prompt = buildScoringPrompt({ question, answer: attempt.answer });
```

`answer-service.ts:314`。

Prompt 由四段围栏数据组成，没有第五段：

| 段 | 行 |
| --- | --- |
| `<<<QUESTION` | `scoring.ts:86` |
| `<<<RUBRIC` | `scoring.ts:90` |
| `<<<REFERENCE_ANSWER` | `scoring.ts:94` |
| `<<<STUDENT_ANSWER` | `scoring.ts:98` |

`question.repair_target` 从未被读取。实验 E04 直接比对了两类题目的评分输入（`contract-level/e04-comparison.json`）：

```json
{"scoring_prompts_identical": true, "scoring_prompt_contains_target": false,
 "scoring_prompt_lengths": [928, 928],
 "scoring_prompt_sections": {"question": true, "rubric": true, "reference_answer": true,
   "student_answer": true, "target_section": false, "hint_section": false}}
```

**普通题与误区验证题进入评分时，Prompt 逐字节相同。**

### A06 评分模型是否明确知道本次需要验证的具体误区？ — 未实现

承接 A05。E04 还做了 M1 / M2 交叉比对：

```json
{"m1_vs_m2": {"scoring_prompts_identical": true, "m1_scoring_contains_m1": false,
  "m1_scoring_contains_m2": false, "m2_scoring_contains_m2": false, "m2_scoring_contains_m1": false}}
```

同一个学习者作答，无论它来自针对 M1 的验证题还是针对 M2 的验证题，评分模型看到的内容完全相同。评分模型只能从 rubric 条目描述里**间接**猜测考察点；而 rubric 是生成阶段由模型写的（见 `existing-question-generation-audit.md` Q04/Q06），不保证包含误区维度。

对比：生成阶段是注入误区的（`question-generator.ts:280-293` 的 `## 本次针对性验证` 块，E04 中 `verification_generation_contains_target: true`）。**信息在生成之后、评分之前丢失。**

### A07 是否能够区分输出正确但解释错误？ — 部分实现

能力存在，但**不是契约保证**，取决于生成阶段是否恰好把“机制解释”拆成独立 rubric 条目。

实验中的 rubric 恰好拆了（c1 外层独立、c2 内层共享、c3 输出正确）：

| 用例 | 作答 | rubric 判定 | 结果 |
| --- | --- | --- | --- |
| D01 | 正确输出 + 正确解释 | `[met, met, met]` | `correct 1` |
| D02 | 正确输出 `[[1,2,5],[3,4]]` + 明确说“内层也被独立复制”（M1） | `[met, not_met, met]` | `partial 0.5` |
| D04 | 正确输出 + 无机制解释 | `[not_met, not_met, met]` | `partial 0.25` |
| D09 | 只有输出 | `[not_met, not_met, met]` | `partial 0.25` |

结论分两层：

- **能区分**：D02 与 D01 被分开，分数从 1 降到 0.5。这是真实能力，不能写成“完全不能区分”。
- **不能表达**：D02 的持久化评价里没有任何字段说明“c2 未通过是因为学习者仍然持有 M1”。`feedback` 是自由文本（“输出正确，但解释中的复制层级说法需要修正。”），`c2.explanation` 也是自由文本。下游没有任何代码能读它。

因此 A07 是部分实现：**分数层面能区分，语义层面不能识别**。

### A08 是否能够识别指定误区的明确表达？ — 未实现

“识别”在 B2 语境下要求结构化判定（哪条误区、依据哪句话、支持还是反驳）。当前没有。

实验对照：

| 用例 | 作答 | 结果 | 持久化差异 |
| --- | --- | --- | --- |
| D06 | 错误输出 + 明确表达 M1（“内层也被复制”） | `incorrect 0`，c2 `not_met` | 无 |
| D07 | 错误输出 + 表达 M2（“变量是值语义”） | `incorrect 0`，c1 `not_met` | 无 |

两者在 `result`、`score` 上完全相同；唯一差异是 `criteria[].explanation` 的自由文本。**没有 `misconception_id` 字段，也没有“命中了哪条误区的哪条指标”的结构。** 下游若想知道“这条作答是不是 M1 复现”，只能对自然语言做字符串匹配。

### A09 是否能够区分未表达误区与已纠正误区？ — 未实现

这是 B2 的核心区分，当前没有任何机制承载。

三种作答在数据上无法区分“学习者已经放弃 M1”与“学习者只是没说”：

| 作答形态 | 当前结果 | 应有的区分 |
| --- | --- | --- |
| 明确写出正确机制（D01） | `correct 1` | 已纠正的证据 |
| 只写输出、不解释（D09） | `partial 0.25` | 未观察，不足以判断 |
| 写出错误机制（D02） | `partial 0.5` | 误区仍存在 |

D09 与 D02 的分数只差 0.25，且**方向可能反直觉**：一个完全没有解释的作答，与一个明确表达错误机制的作答，落在同一量级的分数上。评分模型被要求“按 rubric 给分”，而 rubric 是“输出正确 / 外层独立 / 内层共享”三条，没有任何一条要求“必须给出机制说明，否则判为证据不足”。

服务端也没有把 D09 转成 `unknown` 的规则（A04、A10）。结果是：**“未观察”被压缩成了“部分掌握”**。

### A10 是否能够判断回答信息不足？ — 部分实现

机制存在：`unknown` 是合法的总体状态，且必须附 `unknown_reason`（A04）。但它是一个**模型可选**的输出，不是服务端强制的判定：

- 闭合 schema 里没有 `insufficient_evidence` 或等价字段（`scoring.ts:116`）。
- `parseAssessmentCandidate` 只拒绝非法键（E05 证明：额外顶层键、额外条目键、嵌套 `diagnosis` 对象全部被拒，见 §3）。
- 服务端不检查“作答是否包含推理依据”。

实验证据：D09（仅输出、零解释）被判 `partial 0.25`，而不是 `unknown`。也就是说，在真实链路里“信息不足”没有被触发，而是被 rubric 的第三条（输出正确）吸收了。

### A11 是否能够读取及使用提示曝光信息？ — 部分实现

契约是完整的：

1. 提交作答时冻结提示快照：`contracts.ts:87-99`，`captureHintSnapshot`（`contracts.ts:68-80`）只统计同一题、序号不晚于 `exposure_sequence` 的曝光，且校验 level 3 只能来自 `kind === "answer"`、level 1/2 只能来自 `kind === "hint"`。
2. 快照随评价保存：`ValidatedLearningAssessment.hints`（`contracts.ts:133`）。
3. 适配器据此改证据类型与权重：`evidence-adapter.ts:58-68`（`answer_revealed || hint_level === 3` → `exposure`；`hint_level > 0` → `guided_recall`；否则用 `question.kind`），权重 `HINT_WEIGHT = [1, 0.8, 0.5, 0.1]`（`evidence/evidence.ts:23`）。

缺口在**生产侧没有写入者**：`record-store.ts` 的 23 个方法里没有 `recordExposure`，`exposures` 只在 `create` 时初始化为 `[]`（`record-store.ts:634/684/740`），`server/` 无提示路由，`web/src/api/` 无提示字段，`PracticeQuestionCard.tsx:131` 是静态文案。证据见 `assets/source-trace/exposure-writer-search.txt` 与 `assets/source-trace/hint-surface-search.txt`。

实验后果：19 个用例全部 `evidence_kind: "application"`、`evidence_hint_level: 0`、`answer_revealed: false`。而 E03 的契约级探针证明映射本身是对的——一旦有 exposure，`hint_level 1/2 → guided_recall`、`answer_revealed → exposure`（`contract-level/e03-hint-mapping.json`）。**能力在，通路断。**

### A12 是否存在正式诊断置信度？ — 未实现

唯一的置信度字段是 `evaluator_confidence`，取值恒为常量（A13）。不存在：

- 本次诊断证据的充分程度；
- 该判定对应指标的覆盖情况；
- 多次评分的一致性；
- 任何经数据校准的诊断概率。

`ValidatedLearningAssessment` 的字段集合（`memory/learner/types.ts:425-436`）里没有任何诊断置信字段；证据事件也不带（`evidence-adapter.ts:91-100`）。

### A13 当前置信度是校准结果还是启发式常量？ — 启发式常量

```ts
/**
 * Heuristic confidence weight for rubric-guided automated LLM evaluations.
 * Explicitly documented as a heuristic prior rather than calibrated statistical accuracy.
 */
export const RUBRIC_EVALUATION_CONFIDENCE = 0.8;
```

`evidence-adapter.ts:16`。它参与 `evidenceWeight`（`evidence.ts:73-79`），作用是给“自动评分证据”一个统一的折减系数，让自动评分与人工证据在掌握度更新上不等权。

**必须明确：0.8 不是“模型有 80% 概率正确判断学习者已修复误区”。** 它没有对应的标注数据集、没有混淆矩阵、没有分误区校准。B2 不应继承这个数字作为诊断置信度，也不应为了结构完整另造一个未经校准的数字（规范 §6.4）。

### A14 是否能够追踪诊断结果对应的作答原文？ — 部分实现

- 能定位到 attempt：`LearningAttempt.answer` 是不可变字段，逐字保存（`memory/learner/types.ts:455-464`；前端 `web/src/api/learning.ts:275-276` 注释 “The learner's own answer, verbatim.”），`ValidatedLearningAssessment` 带 `session_id`/`attempt_id`/`question_id`/`question_version`。
- 不能定位到引文：`criteria[].explanation` 是模型自由文本，没有任何“该解释引用了作答的哪一段”的结构，也没有服务端校验引文是否真的存在于作答中。模型可以编造一句“学习者说 X”，服务端不会发现。

B2 契约若要求 `answer_evidence`，必须新增引文存在性校验（见 `diagnostic-contract-design.md` 的引文约束）。

### A15 重新评分是否会覆盖原始评价记录？ — 是，会覆盖

```ts
attempt.progress = input.progress;
```

`record-store.ts:1139` 起的 `completeEvaluation` 直接整体替换 `progress`，不保留历史 assessment。唯一残留的是 `evaluation_attempts` 计数器（`beginEvaluation` 递增，`record-store.ts:1105`；`rollbackEvaluation` 回退，`:1196`）。

测试明确了这个行为：`answer-service.test.ts:347` “re-scores on an explicit retry without changing the answer or creating a new attempt”。

后果：

- 无法比较两次评分的差异（重复一致性无法从生产数据测）；
- 无法审计“上一次判定为误区存在、这一次为不存在”的变化；
- B2 若要做可复核诊断，必须解决这一点（候选设计里作为独立问题处理，不混入评分契约）。

### A16 模型输出能否直接改变误区身份或状态？ — 不能

三层保护，全部有效：

1. 闭合 schema：顶层只允许 `result|feedback|unknown_reason|criteria`（`scoring.ts:116`），条目只允许 `criterion_id|judgment|explanation`（`:132`）。E05 三种越界形态全部 422（§3）。
2. 适配器不产出 `misconception_id`：`evidence-adapter.ts` 全文无 `misconception_id` 赋值，文件头要求 6 明确写 “Omits ... `misconception_id` without verified sources”（`:31`）。
3. 状态机前置条件：`if (!evidence.misconception_id) return false;`（`state-engine.ts:269`）。

实验 `contract-level/e03-misconception-linkage.json`：

```json
{"adapter_emits_misconception_id": false,
 "without_misconception_id": {"changed": false, "status": "active"},
 "with_misconception_id": {"changed": true, "status": "repairing"},
 "thresholds_unchanged": {"evaluator_confidence": 0.8, "hint_level": 0, "kind": "application"}}
```

需要如实说明边界：**拦截点是“证据不带 id”，不是“模型不能影响状态”。** 一旦某个未来改动给证据补上 `misconception_id`，模型的 `result` 就会直接驱动 `active → repairing`（`state-engine.ts:286-293`，条件为 correct + retrieval + hint ≤ 1 + confidence ≥ 0.7 + weight ≥ 0.25）。B2 的契约必须把“谁有权填写这个 id、在什么证据充分性条件下”写死，而不是依赖当前这条隐含的缺失。

另外 `resolved` 在生产代码中**从不被设置**，这一点与 B1 结论一致。

### A17 普通作答证据与专项误区诊断之间如何区分？ — 未实现

数据层只有一个 `LearningEvidence` 类型，没有“普通证据 / 诊断证据”的判别字段：

- `kind` 来自 `question.kind` 或提示等级（`evidence-adapter.ts:58-68`），**不来自“这道题是不是验证题”**；
- 一道 `repair_target` 验证题，只要学习者没用提示，记录的 `kind` 就是 `application`，与普通应用题完全一致；
- 19 个用例（含针对 M1/M2/概率/英语的验证题）全部 `evidence_kind: "application"`。

唯一能区分的地方是回查题目记录上的 `repair_target`，但证据事件本身不引用它，也不带 `question_id` 之外的线索（`question_id` 在 `provenance` 里，但 L1 事件元数据按隐私要求不复制题目私有内容）。

结论：B3 若想“只把专项诊断当作修复证据”，目前只能靠外部回查；这不是一个可冻结的边界。

### A18 当前评分结果如何传递至前端及学习画像？ — 已实现

前端：

```ts
json(res, 200, {
    replayed, pending_action,
    assessment: { result, score, feedback, unknown_reason?, criteria },
    checkpoint: { ... },
});
```

`server/routes/sessions.ts:1446-1460`，注释明确 “never the reference answer, rubric weights or the raw model reply”。前端类型 `PublicAssessment`（`web/src/api/learning.ts:262-268`）与 `PublicAttemptView`（`:271-281`）与之对齐，无诊断字段。

学习画像（`answer-service.ts` 的 `finalizeAttemptUnlocked`）：

```text
buildEvidenceFromAssessment → recordEvidence → recordProfileProjected → completeAttempt
```

阶段枚举见 `memory/learner/types.ts:443-451`。投影时：

- `applyDerivedKnowledgeState` 写入掌握度、置信、稳定性等（`state-engine.ts:220-254`）；
- `applyEvidenceToLinkedMisconception` 因缺 id 直接返回 false（A16）；
- `knowledge_states[].diagnosis` 是 `stateDescription()` 的**固定话术**，按 `state_label` 六选一（`state-engine.ts:60-91`），例如 `misconception` → “存在与当前概念相关的活跃误区，应先修复而不是继续叠加讲解。”

也就是说：前端拿到的是分数与自由文本反馈，画像拿到的是掌握度数值与一句模板化诊断。**没有任何结构化诊断跨过这道边界。**

---

## 3. 评分输出的闭合 schema 与诊断字段的冲突（E05）

规范要求 E05 检查“评分结果是否支持结构化诊断字段”。三种自然扩展形态全部被拒，且失败发生在校验层，不是持久化层：

| 形态 | 模型原始输出新增 | `save` | `evaluate` | 错误码 | 诊断键是否存活 |
| --- | --- | --- | --- | --- | --- |
| `E05_TOPLEVEL` | 顶层 `"misconception_present": true` | 200 | 422 | `invalid_assessment` | 否 |
| `E05_CRITERION` | `criteria[0]."misconception_indicator": "shared_inner_list"` | 200 | 422 | `invalid_assessment` | 否 |
| `E05_NESTED` | 顶层 `"diagnosis": {"verdict": ..., "indicators": [...]}` | 200 | 422 | `invalid_assessment` | 否 |

统一报错：`模型输出未通过评分校验，请重试。`（`answer-service.ts` 的 `failure(422, "invalid_assessment", ...)`）。

按规范 §7 的判定口径，记为 **`UNSTRUCTURED_DIAGNOSTIC_CAPABILITY`**：当前评分契约没有、也不接受任何结构化诊断字段；诊断信息只能存在于 `feedback` 自由文本里，不可解析、不可校验、不可冻结。

这不是一个“加个字段就行”的问题：`parseAssessmentCandidate` 与 `validateAssessmentCandidate` 两处白名单都要改，且 `result`/`score` 的服务端重推逻辑需要定义“诊断判定与 rubric 判定冲突时谁优先”。这正是候选方案 B 与 C 的分歧点（见 `candidate-comparison.md`）。

---

## 4. 由 A01–A18 得出的三个已确认缺陷

以下三条不是理论风险，是本轮有代码位置与实验复现的确认缺陷。它们与 T02 生成链的结论合起来，构成 B2 的问题定义。

### 缺陷 1：评分链不知道自己在验证哪条误区

- 位置：`scoring.ts:68`（签名无 target）、`answer-service.ts:314`（调用只传 question+answer）。
- 复现：E04，`scoring_prompts_identical: true`，`scoring_prompt_lengths: [928, 928]`，`target_section: false`。
- 影响：任何“本次作答是否表明 M1 仍存在”的判断，只能靠 rubric 文本间接传达；而 rubric 由生成模型自由撰写，不保证包含误区维度（T02 Q04/Q06）。

### 缺陷 2：正确输出 + 错误解释只能被“折分”，不能被“命名”

- 位置：`contracts.ts:124-129`（分数是 rubric 覆盖度）、`sessions.ts:1446-1460`（公开投影无诊断字段）。
- 复现：D02 → `partial 0.5`；D06 与 D07 → 同为 `incorrect 0`，仅 `criteria[].explanation` 自由文本不同。
- 影响：B3 无法据现有证据判断“M1 仍然存在”，只能看到一个 0.5 的分数；同一分数也可能来自“输出错误但机制正确”。

### 缺陷 3：提示通路与误区联动在生产中都是断的

- 位置：`record-store.ts` 无 exposure 写入方法；`evidence-adapter.ts` 不产出 `misconception_id`；`state-engine.ts:269` 因此恒返回 false。
- 复现：19/19 用例 `hint_level: 0`、`misconception_status_after: "active"`；E03 契约探针证明映射逻辑本身正确。
- 影响：现有“提示会降低证据权重”“只有显式关联的可靠修复检查才能改变误区状态”两条设计意图，在生产路径上都没有被执行过。

### 未确认为缺陷的部分（避免把理论风险写成缺陷）

- **提示会诱导作答**：机制存在（`HINT_WEIGHT`），但生产无提示，因此“提示导致虚高”在当前版本不可复现。这是**潜在风险**，写入 `risk-register.md`，不写成已确认缺陷。
- **模型可能编造引文**：`criteria[].explanation` 无引文校验，但当前它不进入任何结构化字段，因此不构成“错误诊断”，只是“不可用的诊断”。列为 B2 契约必须新增的保护。
- **`0.8` 导致证据被系统性低估**：无法判断。它只是一个统一折减，没有校准数据说明它偏高还是偏低。不写成缺陷。

---

## 5. 与规范 §6.4 的对应

规范要求区分四件事。当前状态：

| 概念 | 现状 | 载体 |
| --- | --- | --- |
| 普通学习证据权重 | 已实现 | `evidenceWeight` = kind × hint × confidence × spacing（`evidence.ts:73-79`） |
| 模型评分可靠性 | **无独立表达** | 被 `evaluator_confidence = 0.8` 一个常量代表，且它与可靠性不是同一概念 |
| 本次诊断证据充分程度 | **无表达** | 无字段；`unknown` 是唯一近似物，但由模型自由选择 |
| 经数据校准的诊断置信度 | **不存在** | 无标注数据、无混淆矩阵 |

因此 B2 的契约设计必须把“证据充分性”做成**离散条件**（哪些指标必须被观察到），而不是再引入一个没有校准依据的浮点数。这一点在 `diagnostic-contract-design.md` 中落实为 `required_evidence` 与 `insufficient_evidence_conditions`，而不是 `confidence: 0.83`。
