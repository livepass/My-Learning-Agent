# 现有题目生成机制审查（T02，Q01–Q15）

本文件回答规范 §5.3 的 Q01–Q15，并给出 §5.4 要求的信息传递图。结论分四档标注：**已实现** / **部分实现** / **未实现** / **证据不足**。每条结论附实际代码位置与测试或实验依据。

审查对象为基线 `4c21b7e`。符号定位原文见 `assets/source-trace/generation-chain.txt`。

---

## 1. 结论速览

| 编号 | 问题 | 结论 |
| --- | --- | --- |
| Q01 | 当前题目类型有哪些？ | 已实现 |
| Q02 | 不同题型是否具有不同生成约束？ | 未实现 |
| Q03 | 普通题目与误区验证题的 Provider Prompt 有什么区别？ | 已实现（有区别，但只影响生成，不影响评分） |
| Q04 | 当前 rubric 是否能够明确表达误区诊断维度？ | 部分实现（可表达“维度”，但不能表达“该维度的诊断判定”） |
| Q05 | 是否能够定义正确理解的关键表现？ | 部分实现 |
| Q06 | 是否能够定义指定误区仍然存在的关键表现？ | 未实现 |
| Q07 | 是否能够区分结论正确与解释正确？ | 部分实现（rubric 可分条，但总分会把两者混成一个数） |
| Q08 | 是否支持要求学习者提供推理依据？ | 部分实现（题干可要求，契约不保证） |
| Q09 | 当前题目是否可能直接泄露正确答案？ | 证据不足（服务端无检查） |
| Q10 | 提示信息是否影响正式诊断资格？ | 部分实现（证据侧有权重机制，但生产无提示写入者） |
| Q11 | 是否存在题目质量检查或诊断有效性检查？ | 未实现 |
| Q12 | 哪些内容由模型生成，哪些由服务端确定？ | 已实现（字段级闭合） |
| Q13 | 题目版本及评分标准版本如何冻结？ | 已实现 |
| Q14 | 正确答案及内部评分标准是否泄露至前端？ | 已实现（不泄露） |
| Q15 | 当前机制能否拒绝与冻结误区无关的题目？ | 未实现 |

一句话概括：**生成阶段已经“知道”要针对哪条误区，但只把这条信息当作写作提示；没有任何服务端检查确认题目真的针对它，也没有任何结构承载“这条误区应如何被诊断”。**

---

## 2. Q01–Q15 逐项

### Q01 当前题目类型有哪些？ — 已实现

- `QUESTION_KINDS = ["free_recall", "application", "transfer"]`：`question-generator.ts:36`。
- 模型输出必须落在该集合内，且若请求显式指定 `kind`，模型给出的类型必须一致，否则拒绝：`question-generator.ts:130` 之后（`parseGeneratedQuestion`）与测试 `question-generator.test.ts:74`、`:78`。
- 持久化后 `LearningQuestion.kind` 参与证据映射：`evidence-adapter.ts:59-68`（无提示时直接用 `question.kind` 作为 `EvidenceKind`）。

### Q02 不同题型是否具有不同生成约束？ — 未实现

代码里对 `kind` 的处理只有两处：

1. 生成 Prompt 的一句类型声明：`question-generator.ts:254-256`（`题目类型必须是 X` 或从三者中选）。
2. 解析时的枚举校验：`question-generator.ts:130` 起。

**不存在**按题型区分的结构约束，例如：

- `free_recall` 不要求学习者解释；
- `application` 不要求迁移到新场景；
- `transfer` 没有“必须与训练场景不同”的校验。

也没有任何 rubric 条目与题型绑定。测试 `question-generator.test.ts` 中没有按题型差异化约束的用例。

影响：题型目前是一个**标签**，不是一个**约束**。B2 若要“用 transfer 题证明迁移”，现有机制无法保证题目真的要求迁移。

### Q03 普通题目与误区验证题的 Provider Prompt 有什么区别？ — 已实现

区别存在且可复核：

| 项 | 普通题 | 误区验证题 |
| --- | --- | --- |
| `buildQuestionPrompt` 的 `misconception` 入参 | 不传 | 传 `{target_description, verification_goal}`（`question-generator.ts:252`） |
| Prompt 中的专项段落 | 无 | `## 本次针对性验证` + `<<<MISCONCEPTION … MISCONCEPTION>>>` + 验证目标 + 三条设计约束（`question-generator.ts:280-293`） |
| 执行门 | `intent==="review"` 且带目标 → 409 `repair_target_unexpected`（`question-service.ts:226`） | 缺目标 → 409 `repair_target_missing`（`question-service.ts:222`） |
| 目标文本来源 | — | `repairTarget.description`，截断 400 字符（`question-generator.ts:286`） |
| 目标进 Prompt 的调用点 | — | `question-service.ts:344`，`verification_goal` 固定为“检查学习者是否已经用正确概念取代这条错误认知，而不是复述它。” |

实验证据（`assets/diagnostic-experiments/contract-level/e04-comparison.json`）：

```json
"ordinary_vs_verification": {
  "generation_prompts_differ": true,
  "verification_generation_contains_target": true,
  "ordinary_generation_contains_target": false
}
```

原始 Prompt 见 `assets/diagnostic-experiments/provider-input/M1-call01-generation.prompt.txt`（验证题，含 M1 描述）与同目录普通题 Prompt（不含）。

**关键限制**：这个区别只存在于生成阶段。评分阶段的 Prompt 对两类题目完全相同（见 `existing-assessment-audit.md` 的 A05/A06 与 E04 的 `scoring_prompts_identical: true`）。

### Q04 当前 rubric 是否能够明确表达误区诊断维度？ — 部分实现

rubric 的结构是 `{criterion_id, description, weight}`（`question-generator.ts:104` 的允许字段、`:274` 的 Prompt 说明），判定是 `met | partially_met | not_met | unknown`（`contracts.ts:109`）。

因此：

- **能**表达“维度”：一条 criterion 可以写成“指出 b[0] 与 a[0] 指向同一个内层列表对象”（实验题的实际 rubric，见 `assets/diagnostic-experiments/record-snapshots/D02.json`）。
- **不能**表达“该维度的诊断含义”：`met` 只表示“这条标准满足了”，不表示“正确理解被证据支持”；`not_met` 只表示“没满足”，不表示“指定误区被观察到”。判定词汇里没有 `supported / contradicted / not_observed` 这类诊断语义。
- **不能**表达“证据不足”：`unknown` 是 rubric 级判定，会被服务端整体折算为 `result: "unknown"` 且 `score` 为 `undefined`（`contracts.ts:118`、`:126`），无法表达“结论正确但诊断证据不足”这种组合。

影响：rubric 能承载诊断**内容**，不能承载诊断**结论**。这是候选 A（扩展现有 rubric）必须面对的核心问题。

### Q05 是否能够定义正确理解的关键表现？ — 部分实现

- 可以：把它写进 rubric 条目描述，并让模型按条目判定（`question-generator.ts:274`）。
- 不可靠：条目描述由模型生成，服务端只校验长度（`MAX_CRITERION_DESCRIPTION_CHARS = 500`，`question-generator.ts:30`）、权重为正、id 合法、条数 ≤ 8（`:142`），**不校验这条描述是否真的描述了“正确理解”**。
- 没有独立于 rubric 的“正确理解指标”字段，因此无法区分“这是评分条目”与“这是诊断指标”。

### Q06 是否能够定义指定误区仍然存在的关键表现？ — 未实现

全仓不存在任何字段承载“这条误区的典型表现是什么”。可查证据：

- 生成 Prompt 只给模型一段**误区描述**（`question-generator.ts:286`），不给“该误区的可观察表现”。
- 题目契约里没有 `misconception_indicators` 一类字段：`question-generator.ts:104` 的允许字段是 `["prompt","kind","reference_answer","rubric","hints"]`，多一个键就拒绝（`模型输出包含不允许的字段`）。
- 评分契约里同样没有：`scoring.ts:116` 的允许字段是 `["result","feedback","unknown_reason","criteria"]`，E05 实验证明加任何诊断字段都会被 422 拒绝（`assets/diagnostic-experiments/run.log` 的 `E05_TOPLEVEL` / `E05_CRITERION` / `E05_NESTED`，均为 `evaluate_status: 422`、`diagnostic_key_survived: false`）。

这是本轮确认的**第一个契约级缺口**：系统能说“要验证哪条误区”，但不能说“这条误区长什么样”。

### Q07 是否能够区分结论正确与解释正确？ — 部分实现

- 结构上**能**：rubric 可分条，实验题把“输出正确”与“内层共享”分成 c3 与 c2（`record-snapshots/D02.json`）。
- 结果上**部分能**：D02（正确输出 + 明确 M1 解释）得到 `partial 0.5`（c2 判 `not_met`），而 D01（正确输出 + 正确解释）得到 `correct 1`。说明 rubric 分条确实能惩罚“结论对、解释错”。
- 但**总分只有一个数**：`score = Σ(weight/totalWeight × {met:1, partially_met:0.5, else:0})`（`contracts.ts:126-129`），`result` 由判定组合重算（`:118-120`）。0.5 既可能是“结论对解释错”，也可能是“结论对解释只对一半”，二者在持久化记录中不可区分（比较 D02 的 0.5 与 D05 的 0.75、D04 的 0.25 即可看出这条数轴把多种语义压扁了）。

影响：普通评分**部分地**具备“结论 vs 解释”的区分力，但区分力停留在**分数**层面，不进入**诊断**层面。

### Q08 是否支持要求学习者提供推理依据？ — 部分实现

- 题干可以要求：实验题题干即为“请写出输出，并解释为什么”（`record-snapshots/D02.json` 的 `prompt`）。
- 但这是**模型写进题干**的，不是契约强制的：`kind` 与 `prompt` 之间没有“必须要求解释”的约束（见 Q02）。
- 作答契约接受任意非空字符串，不区分“结论”与“理由”，也没有长度或结构下限：`prepareLearningAttempt`（`contracts.ts:87-99`）只要求 checkpoint 匹配，答案原文存 `answer`。

影响：B2 若要把“解释”作为诊断证据，不能依赖现有契约保证解释存在，必须自己定义“证据不足”的判定。

### Q09 当前题目是否可能直接泄露正确答案？ — 证据不足

- 服务端**没有**任何检查“题干是否包含参考答案”的逻辑。搜索 `prompt.includes` / `泄露` 在 `learning/` 下的生产文件无命中（`assets/source-trace/generation-chain.txt` 可复核，仅 `evidence-adapter.ts:30` 与 `record-store.ts:114` 的注释提到“不泄露”）。
- 结构上题干与参考答案是两个字段，模型完全可以在 `prompt` 里写出答案。Prompt 里有一句“参考答案与评分标准同样围绕正确理解”（`question-generator.ts:291`），但那是**写作建议**，不是校验。
- 本轮的确定性实验没有专门构造“题干泄题”的样本，因此不能断言“会发生”，只能断言“服务端不会拦”。

结论标注为证据不足：机制上无保护，实际发生率未测。

### Q10 提示信息是否影响正式诊断资格？ — 部分实现

现有设计**意图**是让提示影响证据权重：

- `LearningQuestion.hints` 由模型生成（0–5 条，每条 ≤ 300 字符，`question-generator.ts:31-32`、`:173-174`）。
- 证据适配器把 `hints.hint_level` 与 `answer_revealed` 映射为 `exposure` / `guided_recall` / 原题型（`evidence-adapter.ts:59-68`）。
- 状态引擎按 `KIND_WEIGHT × HINT_WEIGHT[hint_level] × evaluator_confidence × spacingWeight` 计算证据权重，`exposure` 的 KIND_WEIGHT 为 0（`state-engine.ts` 的常量区）。

但生产链路**没有提示的写入者**，因此 `hint_level` 恒为 0：

- `LearningRecordStore` 没有任何 exposure 写入方法（`record-store.ts` 的方法清单见 `assets/source-trace/exposure-writer-search.txt`；`exposures: []` 只在 `:634/:684/:740` 初始化）。
- 服务端没有任何提示下发路由（`grep -rn "hints" apps/learning-agent/src/server/` 无命中）。
- 前端 API 客户端没有任何提示字段（`grep -rn "hints" apps/learning-agent/web/src/api/` 无命中）。
- 练习卡片上的“提示”是**静态文案**：`PracticeQuestionCard.tsx:131-135` 渲染 `t("practice.question.hint")`，中文为“先独立作答，提交后再看评分。提示使用情况会被如实记录。”——它承诺记录，但链路里没有记录点。
- 唯一读取 `record.exposures` 的地方是分支编辑保护（`branch-edit-guard.ts:48`、`:73`），它为一个没有生产者的概念做保护。

实验证据：19 个真实链路用例全部为 `evidence_kind: "application"`、`hint_level: 0`（`assets/diagnostic-experiments/run.log` 的 `[cases]` 行）；契约级实验 E03 证明一旦提供 `exposures`，映射本身是正确的（`no_hint → application`、`hint_level_1/2 → guided_recall`、`answer_revealed → exposure`，见 `contract-level/e03-hint-mapping.json`）。

结论：**机制已实现，通路未接通**。这是本轮确认的第二个缺口，性质是“能力存在但不可达”，不是“设计缺失”。

### Q11 是否存在题目质量检查或诊断有效性检查？ — 未实现

`question-generator.ts` 的模块注释自己写明了边界（`:20-23`）：

```text
2. **A generated question is not a fact-checked one.** Passing this module
   means the structure is sound and the source is traceable; it says nothing
   about subject-matter correctness, so nothing here marks a question
   "verified".
```

服务端校验的全部内容是结构性的：JSON 闭合、字段白名单、类型枚举、id 正则、权重为正且有限、条数与长度上限（`question-generator.ts:125-190`）。没有任何检查回答：

- 这道题是否真的针对冻结误区？
- 这道题能否引出正确理解的表现？
- 这道题是否只靠背诵就能答对？

E04 的 `verification_generation_contains_target: true` 只证明**目标文本进了 Prompt**，不证明**题目真的针对它**。二者不可混为一谈。

### Q12 哪些内容由模型生成，哪些由服务端确定？ — 已实现

模型可写字段（`question-generator.ts:104`）：

```text
prompt, kind, reference_answer, rubric, hints
```

服务端写入的字段（`question-service.ts:443-485` 的 `toLearningQuestion` + `question-generator.ts:300-302` 的 `newQuestionIdentity`）：

```text
question_id, question_version, concept_id, concept_label, goal_id,
rubric_version ("c1-v1"), knowledge, repair_target, generation{request_id, fingerprint, after_attempt_id?, review?, course_id?}
```

`repair_target` 的注释明确写了来源（`question-service.ts:466-467`）：

```text
// E5.2-B1: the target comes from the server's own resolution — never from
// `generated`, whose only contribution is the question text.
```

测试 `question-generator.test.ts:141`（“refuses fields the model does not own”）与 `:148`（模型给 `rubric_version: "model-v9"` 被拒绝）覆盖了这条边界。

### Q13 题目版本及评分标准版本如何冻结？ — 已实现

- 题目版本：`newQuestionIdentity()` 生成 `question_id` 与 `question_version: "1"`（`question-generator.ts:300-302`），提交后不可变；`sameQuestion` 以二者共同判等（`contracts.ts:41-43`）。
- rubric 版本：`QUESTION_RUBRIC_VERSION = "c1-v1"`（`question-generator.ts:26`），写入题目（`:183`），再写入每次评分（`contracts.ts:132`）与证据 provenance（`evidence-adapter.ts:82`）。
- 题目内容在作答时被深拷贝进 attempt（`contracts.ts:96` 的 `structuredClone(question)`），测试 `contracts.test.ts:83`（“copies the private question, so later edits cannot change the saved rubric”）覆盖。
- 重评分不会改写已冻结的 rubric：`completeEvaluation` 只替换 `attempt.progress`，不触碰 `attempt.question`（`record-store.ts:1139` 起）。

限制：版本号是**常量**，不是内容哈希。`c1-v1` 无法反映 rubric 语义的变化；若未来 rubric 结构扩展（如加入诊断条目），必须升版本号，且旧题目的 `c1-v1` 与新题目的版本要在评分时分流。

### Q14 正确答案及内部评分标准是否泄露至前端？ — 已实现

- 公共投影 `publicQuestion` 只暴露 `question_id, question_version, concept_id, goal_id, prompt, kind` 加 `review?` 与 `verification?{description}`（`contracts.ts:53-64`）。
- `verification` 只给 `repair_target.description`，不给 `misconception_id`、`course_id`、`profile_version`、`offer_id`（注释见 `types.ts:312-316`）。
- 测试 `contracts.test.ts:52`（“does not expose private scoring or answer material with the question”）断言 `rubric / rubric_version / hints / reference_answer` 均不在公共视图里。
- 前端 API 类型 `PublicAssessment` 的注释写明“never the reference answer or rubric weights”（`web/src/api/learning.ts:261-281`）。

### Q15 当前机制能否拒绝与冻结误区无关的题目？ — 未实现

- 唯一的拒绝是**执行门**，检查的是“请求形态”：验证题必须带目标（`question-service.ts:222`），普通题必须不带（`:226`）。
- 生成完成后，服务端做 `revalidateRepairTarget`（`question-service.ts` 中 `sessionWritable` 之后、`commitQuestion` 之前；路由层实现见 `server/routes/sessions.ts:1290` 附近），检查的是“目标是否仍是当前 offer”，**不检查题目内容**。
- 没有任何语义检查把 `generated.prompt` / `rubric` 与 `repairTarget.description` 对照。

因此：一道**跑题**的验证题（例如题干问“深拷贝怎么写”，而目标是“浅拷贝会递归复制”）会被正常提交并冻结，因为它在结构上完全合法。

---

## 3. 信息传递图（§5.4）

```text
LearnerProfile (L1)
    ↓ ①
TrustedMisconceptionTarget
    ↓ ②
TeachingOffer (offer_id)
    ↓ ③
PendingRepairTarget
    ↓ ④
QuestionGenerationRequest
    ↓ ⑤
Question Prompt
    ↓ ⑥
Provider
    ↓ ⑦
GeneratedQuestion (raw JSON)
    ↓ ⑧
结构化输出校验
    ↓ ⑨
LearningQuestion (frozen)
```

### 边 ① LearnerProfile → TrustedMisconceptionTarget

| 维度 | 内容 |
| --- | --- |
| 传递信息 | `misconception_id`（学习者选中的候选）+ 服务端从画像读出的 `concept_id`、`course_id`、`description`、`profile_version` |
| 权威来源 | 画像（L1）；`misconception_id` 只作为**候选**，其余字段全部由服务端写入 |
| 模型生成 | 无 |
| 服务端补充 | 概念、课程、描述、画像版本、`confirmed_at`、`source` |
| 客户端可提供 | 只有 `misconception_id` 候选 |
| 必须冻结 | 描述文本（`canonicalizeMisconceptionDescription`）、`profile_version` |
| 影响诊断有效性 | 描述是后续唯一的“诊断目标文本”，其精确度决定诊断能做到多细 |

代码：`repair-target.ts:100-146`；信任边界注释见该文件开头（“a model or client may supply `misconception_id` as a *candidate*. Everything else in the target … is written from the stored profile by the server.”）。测试：`server.e52-b1-verification.test.ts` 的 E01/Q01/V02、E03/Q07。

### 边 ② TrustedMisconceptionTarget → TeachingOffer

| 维度 | 内容 |
| --- | --- |
| 传递信息 | 目标全部字段 + 派生 `offer_id` |
| 权威来源 | 服务端 |
| 模型生成 | 无 |
| 服务端补充 | `offer_id = sha256(["misconception-repair-offer-1", sessionId, misconception_id, concept_id, course_id, canonical(description), profile_version, confirmed_at])` 前 24 位 |
| 客户端可提供 | 无（`offer_id` 是不透明回显，不是凭据） |
| 必须冻结 | `offer_id` 绑定会话、目标与确认时刻 |
| 影响诊断有效性 | 决定“哪一次确认”对应哪一道题；切换目标后旧 offer 失效 |

代码：`repair-target.ts:156-172`；`withTeachingOffer` 见 `:201-212`（教学邀请额外绑定 `teaching_execution_id`）。测试：`server.e52-b1-verification.test.ts` 的 E02/V06（切换目标被检测）。

### 边 ③ TeachingOffer → PendingRepairTarget

| 维度 | 内容 |
| --- | --- |
| 传递信息 | 当前待验证的目标（含 `offer_id`） |
| 权威来源 | 记录存储 |
| 模型生成 | 无 |
| 服务端补充 | 写入时机与幂等键（`beginTeachingTarget` / `setPendingRepairTarget`） |
| 客户端可提供 | 无 |
| 必须冻结 | `offer_id` 必须与 `teaching_offer.offer_id` 一致 |
| 影响诊断有效性 | 保证“正在验证的”就是“刚才确认的” |

代码：`record-store.ts:714-763`（`setPendingRepairTarget`）、`:764-790`（`beginTeachingTarget`）。测试：`record-store.test.ts`。

### 边 ④ PendingRepairTarget → QuestionGenerationRequest

| 维度 | 内容 |
| --- | --- |
| 传递信息 | 客户端只传 `intent: "misconception_verification"` 与 `repair_offer_id`（不透明回显） |
| 权威来源 | 记录存储（服务端据此解析目标） |
| 模型生成 | 无 |
| 服务端补充 | `request_id`、`expected_revision`、`after_attempt_id`、`learning_action` 的校验 |
| 客户端可提供 | `concept`（人类可读标签）、`kind`、`designated`、`allow_model_fallback`、`intent`、`repair_offer_id` |
| 必须冻结 | 请求指纹（`requestFingerprint`，排除 `request_id` / `expected_revision`）用于幂等 |
| 影响诊断有效性 | 客户端**不能**指定目标内容，只能指定“验证哪个已确认目标” |

代码：`question-request.ts:39-90`（字段与注释）、`:152-159`（指纹）、`:162-259`（解析与白名单）。测试：`question-request.test.ts`。

### 边 ⑤ QuestionGenerationRequest → Question Prompt

| 维度 | 内容 |
| --- | --- |
| 传递信息 | 概念标签、目标标题、题型声明、材料、**误区描述 + 验证目标** |
| 权威来源 | 概念/目标/误区来自服务端；材料来自 L2 或“无外部资料”分支 |
| 模型生成 | 无（此边是输入构造） |
| 服务端补充 | 所有围栏标记、截断（误区 400 字符、材料 20 000 字符）、反注入声明 |
| 客户端可提供 | `concept` 标签（但拒绝合成标识，`question-request.ts:173-175`） |
| 必须冻结 | 误区描述文本（截断后）与验证目标固定句 |
| 影响诊断有效性 | **这是全链路唯一把“诊断目标”交给模型的地方**；评分阶段不再给 |

代码：`question-generator.ts:242-297`；调用点 `question-service.ts:344`。原始 Prompt：`assets/diagnostic-experiments/provider-input/M1-call01-generation.prompt.txt`。

### 边 ⑥ Question Prompt → Provider

| 维度 | 内容 |
| --- | --- |
| 传递信息 | 完整 Prompt；调用参数 `maxTokens: 4_096`、`timeoutMs: 60_000` |
| 权威来源 | 服务端 |
| 模型生成 | 无 |
| 服务端补充 | 超时与 token 上限；失败码 `model_not_ready / model_timeout / model_aborted / model_error / empty_output / invalid_output` |
| 客户端可提供 | 无 |
| 必须冻结 | 无（请求体可留档，见 `provider-input/*.request.json`） |
| 影响诊断有效性 | 模型只看到描述，看不到“该误区的可观察表现”；诊断标准只能靠模型即兴推断 |

代码：`question-generator.ts:340-360`（`generateQuestion` 的调用参数与失败分支）。测试：`question-generator.test.ts:259`、`:277`、`:287`。

### 边 ⑦ Provider → GeneratedQuestion（原始 JSON）

| 维度 | 内容 |
| --- | --- |
| 传递信息 | `{prompt, kind, reference_answer, rubric, hints}` |
| 权威来源 | 模型 |
| 模型生成 | 全部五个字段 |
| 服务端补充 | 无（此时尚未补充） |
| 客户端可提供 | 无 |
| 必须冻结 | 无（尚未冻结，下一步校验后才可能持久化） |
| 影响诊断有效性 | rubric 是否包含诊断维度、参考答案是否正确、题干是否泄题，全部由模型决定 |

原始输出：`assets/diagnostic-experiments/provider-output/*.json`（48 个）。

### 边 ⑧ GeneratedQuestion → 结构化输出校验

| 维度 | 内容 |
| --- | --- |
| 传递信息 | 上述五个字段 |
| 权威来源 | 服务端规则 |
| 模型生成 | 无 |
| 服务端补充 | 校验结论：通过 / 具体失败码 |
| 客户端可提供 | 无 |
| 必须冻结 | 无 |
| 影响诊断有效性 | 校验只覆盖结构，不覆盖语义；一道跑题但结构合法的题会通过 |

代码：`question-generator.ts:125-190`（`parseGeneratedQuestion`）。测试：`question-generator.test.ts:34-157`（13 个解析用例）。

### 边 ⑨ 校验后 → LearningQuestion（冻结）

| 维度 | 内容 |
| --- | --- |
| 传递信息 | 模型五字段 + 服务端身份/版本/来源/目标 |
| 权威来源 | 服务端 |
| 模型生成 | `prompt, kind, reference_answer, rubric, hints` |
| 服务端补充 | `question_id, question_version, concept_id, concept_label, goal_id, rubric_version, knowledge, repair_target, generation{...}` |
| 客户端可提供 | 无 |
| 必须冻结 | 全部字段；提交后不可变 |
| 影响诊断有效性 | **`repair_target` 冻结在题目上，但评分阶段从不读取它**（见 `existing-assessment-audit.md` A05） |

代码：`question-service.ts:443-485`；冻结写入 `record-store.ts:856-1006`（`commitQuestion`，`expectedRepairOfferId` 在写边界内复核）。测试：`server.e52-b1-verification.test.ts` 的 Q06（生成期间目标失效则不冻结）、Q12/A06（冻结目标跨重启存活）。

### 图示：诊断信息在哪条边上丢失

```text
①  ②  ③  ④  ⑤  ⑥  ⑦  ⑧  ⑨
✓  ✓  ✓  ✓  ✓  ✓  ✓  ✓  ✓    ← repair_target 一路携带，直到 LearningQuestion

                          ┌─ 评分 Prompt 不含 repair_target（A05）
                          │
LearningQuestion ─────────┴─ EvidenceEvent 不含 misconception_id（A16）
                          │
                          └─ 持久化 assessment 无诊断字段（A17/E05）
```

生成链把“针对哪条误区”带到了终点，但**没有把“这条误区应如何被诊断”带进契约**，而且**评分链在起点就把它丢掉了**。

---

## 4. 本轮新增的两条确认结论

1. **题型是标签不是约束（Q02）**：现有三题型之间没有生成约束差异，B2 不能假设 `transfer` 题一定要求迁移。
2. **无题目质量/诊断有效性检查（Q11、Q15）**：服务端只校验结构，跑题的验证题会被正常冻结。这直接决定 B2 必须自己提供“诊断计划 + 证据匹配”，而不能指望生成阶段自动产生可诊断的题目。

其余结论（Q04/Q05/Q06/Q07/Q08）共同指向同一个判断：**rubric 能装内容，装不下诊断结论；而诊断结论所需的“误区表现”字段在整个契约里不存在。**
