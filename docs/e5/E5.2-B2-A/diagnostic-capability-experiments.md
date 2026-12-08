# 现有机制确定性诊断实验（T04）

本文件记录 D01–D10、E01–E05、X01–X04 的结构性实验。原始数据全部在 `assets/diagnostic-experiments/`：22 个用例结果（`results/`）、19 份持久化记录（`record-snapshots/`）、19 份证据事件（`evidence-events/`）、48 份 Provider Prompt 与请求体（`provider-input/`，另有 4 份调用索引）、48 份 Provider 原始输出（`provider-output/`）、6 份契约级探针（`contract-level/`），以及 `journal.json`、`summary.json`、`run.log`。

## 0. 先说清楚这些实验证明什么、不证明什么

**证明的：** 当前数据契约与信息传递链能否表达不同的认知状态。

**不证明的：**

- 真实大模型会不会做出正确判断。评分侧的 Provider 是确定性 fixture：它按用例标签返回**预先写好**的评分判定，不阅读作答内容。因此本组实验测的是“系统拿到某个判定之后会怎样”，不是“模型会不会给出这个判定”。
- 真实学习者数据。全部数据在 `mkdtemp` 创建的临时目录中生成，脚本退出时删除（`scripts/e52-b2a-diagnostic-experiments.mts` 的 `cleanup` 带 realpath 守卫）。

**驱动的是真实生产代码：** `handleSessionsRoutes`（真实 HTTP 路由）、`LearningRecordStore`、`answer-service` 的 `evaluateAttempt`、`scoring.ts` 的 `parseAssessmentCandidate`、`contracts.ts` 的 `validateAssessmentCandidate`、`evidence-adapter.ts` 的 `buildEvidenceFromAssessment`、`state-engine.ts` 的 `applyEvidenceToLinkedMisconception`、`profile-store` 的投影。只有模型补全被替换。

运行方式：`node_modules/.bin/tsx scripts/e52-b2a-diagnostic-experiments.mts`。本轮运行于 `2026-12-08T12:42:43.362Z` 开始、`12:42:46.892Z` 结束（`summary.json`）。

---

## 1. 实验环境

四个独立环境，每个都有自己的课程、概念与误区身份（不是靠改描述文本模拟切换）：

| 环境 | 概念 ID | 课程 ID | 误区 |
| --- | --- | --- | --- |
| M1 | `concept_352e7e7feaf0` | `course_2c9efb9f` | 认为 Python 浅拷贝会递归复制所有嵌套对象 |
| M2 | `concept_0d32dde0a31c` | `course_bacb69c8` | 认为浅拷贝之后修改嵌套列表不会影响原列表 |
| 条件概率方向 | `concept_3c9cf69e945f` | `course_feb149a9` | 认为 P(A\|B) 与 P(B\|A) 总是相等 |
| 英语时态 | `concept_c299c62ee0aa` | `course_cabb301d` | 认为一般过去时和现在完成时可以无条件互换 |

M1 与 M2 是**两条独立的误区记录**，各有自己的 `misconception_id`、自己的概念、自己的课程；E04 用它们做评分输入比对，因此“M1 和 M2 收到相同评分输入”不是因为它们是同一条误区。

Python 题（`PY_QUESTION`）就是规范 §7.5 E01 的代码片段：

```python
a = [[1, 2], [3, 4]]
b = a.copy()
b[0].append(5)
print(a)
```

rubric 三条：c1 外层独立（权重 1）、c2 内层共享（权重 2）、c3 输出正确（权重 1）。

---

## 2. 用例编号与规范场景的映射

规范 §7.4 的 D01–D10 描述的是**十种认知状态**；本轮脚本的 D01–D10 是为“在同一道题上覆盖这些状态”而重新编排的用例，编号并非一一对应。为避免误读，映射如下（这是偏离，必须披露）：

| 规范 §7.4 场景 | 本轮用例 | 说明 |
| --- | --- | --- |
| 正确结论与正确解释 | D01 | 完整正确，含内层共享 |
| 正确结论但明确错误解释 | D02 | 输出对，解释是 M1 |
| 错误结论且体现指定误区 | D06 | 输出错 + 明说“递归复制” |
| 错误结论但属于其他无关错误 | D07 | 输出错，解释是“列表是值类型”（M2 方向，不是 M1） |
| 仅给出正确结论，不提供解释 | D09 | 只有 `[[1, 2, 5], [3, 4]]` |
| 表达部分正确关系，同时存在遗漏 | D05 | “可能是同一个”，不确定 |
| 回答“不知道” | **未覆盖** | 脚本没有构造纯“不知道”作答；最接近的是 D04（只报运行结果） |
| 回答与题目无关 | **未覆盖** | 脚本没有构造离题作答 |
| 使用关键提示后给出正确回答 | D10 | 作答复述提示内容；生产侧无曝光写入者，因此 `hint_level` 仍为 0 |
| 同知识点 M1/M2 的不同误区表现 | D07（M2 方向）+ E04（M1/M2 环境对照） | M2 的独立环境在 E04 中生成与评分 |

两处**未覆盖**（“不知道”“与题目无关”）如实列出，不假装覆盖。它们对结论的影响：这两类作答在当前契约下都会被压成 `partial` 或 `incorrect`，不会变成 `unknown`——这一点已由 D04/D09 的同类证据支持，但严格来说这两条具体用例未执行。

另外披露一处措辞偏离：规范示例的 M2 是“赋值语句会创建与原对象完全独立的副本”，本轮 M2 用的是“认为浅拷贝之后修改嵌套列表不会影响原列表”。两者是同一类误区（对象身份/复制深度的误解），但**不是同一句话**；实验只依赖它们是两条独立身份、且都与浅拷贝语义相关的误区，不依赖具体措辞。

---

## 3. D01–D10：同一道题上的十种作答

全部在 M1 环境、同一道验证题上执行，`save 200 / evaluate 200 / finalize 200`。

| 用例 | 作答要点 | result | score | rubric 判定 | 证据 kind | 误区状态 |
| --- | --- | --- | --- | --- | --- | --- |
| D01 | 输出对 + 外层独立 + 内层共享 | `correct` | 1 | `[met, met, met]` | `application` | `active` |
| D02 | 输出对 + “递归复制所有嵌套对象”（M1） | `partial` | 0.5 | `[met, not_met, met]` | `application` | `active` |
| D03 | 与 D01 等价，换一种说法 | `correct` | 1 | `[met, met, met]` | `application` | `active` |
| D04 | 只报“我运行了一下，输出是 …” | `partial` | 0.25 | `[not_met, not_met, met]` | `application` | `active` |
| D05 | “里面的列表可能是同一个”（不确定） | `partial` | 0.75 | `[met, partially_met, met]` | `application` | `active` |
| D06 | 输出错 + 明说递归复制 | `incorrect` | 0 | `[not_met, not_met, not_met]` | `application` | `active` |
| D07 | 输出错 + “列表是值类型” | `incorrect` | 0 | `[not_met, not_met, not_met]` | `application` | `active` |
| D08 | 输出对 + 简短正确解释 | `correct` | 1 | `[met, met, met]` | `application` | `active` |
| D09 | 只有输出 | `partial` | 0.25 | `[not_met, not_met, met]` | `application` | `active` |
| D10 | “提示里说输出是 …” | `partial` | 0.25 | `[not_met, not_met, met]` | `application` | `active` |

### 观察 1：D06 与 D07 在持久化层无法区分

两者 `result` 都是 `incorrect`、`score` 都是 0、证据都是 `{kind: "application", result: "incorrect", score: 0, hint_level: 0}`。唯一差异是 `criteria[].explanation` 的自由文本：

- D06 c2：“明确否认内层共享。”
- D07 c1：“用值语义解释，未涉及对象引用。”

**“答错且体现 M1”与“答错但错在别处”产生了完全相同的学习证据。** 这正是规范 E02 要检查的“禁止将所有错误答案归因于冻结误区”——当前系统既不会归因，也没有能力避免归因，因为它根本不携带归因。

### 观察 2：D09 被压成 `partial 0.25`，不是“证据不足”

只有输出的作答（无任何解释）拿到 0.25，与“输出对 + 完全没有机制解释”的 D04 完全相同。系统没有把“信息不足”表达为 `unknown`；`unknown` 只在模型主动给出 `unknown` 判定时出现，而本组 fixture 从未给出（这是 fixture 的行为，也是生产契约允许的行为：没有任何服务端规则要求“无解释 ⇒ unknown”）。

### 观察 3：D10 的“使用提示”在生产路径上完全不可见

D10 的作答文本直接引用了提示内容，但 `hint_snapshot` 仍是 `{through_sequence: 0, exposure_ids: [], hint_level: 0, answer_revealed: false}`，证据 kind 仍是 `application`。原因不是映射逻辑错，而是**没有任何代码写入 `record.exposures`**（`assets/source-trace/exposure-writer-search.txt`：23 个 store 方法中无 exposure writer；`exposures: []` 仅在 `create` 时初始化）。

### 观察 4：19/19 用例的误区状态都是 `active`

包括 D01（完整正确）在内，没有任何一次作答让误区状态前进。原因见 §5 的联动探针：证据不携带 `misconception_id`，`applyEvidenceToLinkedMisconception` 第一行就返回 false。

---

## 4. E01 / E02：规范指定的两个重点对照

### E01：相同正确输出、不同解释

| 用例 | 作答 | result | score | rubric |
| --- | --- | --- | --- | --- |
| E01A | 输出对 + “外层被复制，内部列表仍被共同引用” | `correct` | 1 | `[met, met, met]` |
| E01B | 输出对 + “copy 会复制所有嵌套对象，但 Python 会自动同步” | `partial` | 0.5 | `[met, not_met, met]` |
| E01C | 只有输出 `[[1, 2], [3, 4]]` + “递归复制，所以不影响 a” | `incorrect` | 0 | `[not_met, not_met, not_met]` |

逐条回答规范 §7.5 的五个观察点：

1. **rubric 能否区分 A/B/C？** 能，前提是 rubric 恰好把“内层共享”拆成独立条目（本例 c2）。这是生成阶段自由撰写的产物，不是契约保证（T02 Q04）。
2. **是否允许模型给出相同普通评分？** 允许。E01C 与 D06 完全相同；若生成模型没写 c2 条目，E01B 会得到 `correct 1`，与 E01A 无法区分。
3. **服务端能否识别相同总分对应不同诊断意义？** 不能。E01B 的 0.5 也可能来自“输出错但机制对”的组合（rubric 权重允许）。
4. **持久化数据是否保留区别？** 只保留在 `criteria[].explanation` 自由文本里。
5. **最终证据能否区分三者？** 不能。三者证据分别 `correct`/`partial`/`incorrect`，但都不含任何误区信息；`correct` 也不区分“真懂”与“蒙对”。

### E02：错误答案但不是指定误区

E02 复用 D07 的作答（“Python 的列表是值类型，赋值和拷贝都会复制内容”），结果 `incorrect 0`，与 D06（明确的 M1 表现）在证据层完全相同。

结论：**当前系统不能区分“回答错误”与“指定误区仍然存在”**——它两者都不表达。

---

## 5. E03：猜测、提示与答案曝光

### 生产半边

D10 已经证明：作答文本里出现“提示”字样，不会产生任何提示记录。

### 契约半边（明确标注为 contract-level）

`captureHintSnapshot` 与 `buildEvidenceFromAssessment` 是纯函数，因此用合成曝光历史直接调用，看“如果有曝光会怎样”（`contract-level/e03-hint-mapping.json`）：

| 场景 | hint_snapshot | 证据 kind | hint_level |
| --- | --- | --- | --- |
| no_hint | `{through_sequence: 0, ids: [], level: 0, revealed: false}` | `application` | 0 |
| hint_level_1 | `{through_sequence: 1, ids: [exp_…], level: 1}` | `guided_recall` | 1 |
| hint_level_2 | `{through_sequence: 1, level: 2}` | `guided_recall` | 2 |
| answer_revealed | `{through_sequence: 1, level: 3, revealed: true}` | `exposure` | 3 |

**映射逻辑本身正确且保守**：看答案 → 权重 0 的 `exposure`；提示 → `guided_recall`（权重 0.45，再乘 `HINT_WEIGHT`）。

### 联动探针（`contract-level/e03-misconception-linkage.json`）

同一条正确证据，喂两次给真实状态机：

```json
{"adapter_emits_misconception_id": false,
 "without_misconception_id": {"changed": false, "status": "active"},
 "with_misconception_id": {"changed": true, "status": "repairing"},
 "thresholds_unchanged": {"evaluator_confidence": 0.8, "hint_level": 0, "kind": "application"}}
```

结论：**状态机的入口是通的，缺的是“谁有资格填这个 id”。** 这个空缺由 B2 的契约定义，由 B3 的证据资格审查决定，不能由适配器自己补。

### 规范 §7.5 E03 的五种条件对照

| 条件 | 现有契约能否表达 | 依据 |
| --- | --- | --- |
| 无提示独立回答 | 能（`hint_level 0`） | D01 |
| 使用普通提示 | 契约能，生产不能（无写入者） | E03 契约表 |
| 使用关键提示 | 契约能，生产不能 | 同上 |
| 明确表示猜测 | **不能** | 无“猜测”字段；模型只能写进 `feedback` |
| 仅复述已曝光答案 | 契约能（`answer_revealed`），生产不能 | E03 契约表 |

规范特别要求“不能仅凭回答简短就认定学习者猜测”。当前系统没有做这个推断——这是对的——但它也没有任何地方能记录“学习者自述猜测”。这是一个**能力空缺**，不是缺陷（没有任何代码在做错误推断）。

---

## 6. E04：M1 / M2 的评分输入差异

`contract-level/e04-comparison.json` 全文：

```json
{
  "ordinary_vs_verification": {
    "generation_prompts_differ": true,
    "verification_generation_contains_target": true,
    "ordinary_generation_contains_target": false,
    "scoring_prompts_identical": true,
    "scoring_prompt_contains_target": false,
    "scoring_prompt_lengths": [928, 928]
  },
  "m1_vs_m2": {
    "scoring_prompts_identical": true,
    "m1_scoring_contains_m1": false,
    "m1_scoring_contains_m2": false,
    "m2_scoring_contains_m2": false,
    "m2_scoring_contains_m1": false,
    "generation_prompt_m1_contains_m1": true
  },
  "scoring_prompt_sections": {
    "question": true, "rubric": true, "reference_answer": true, "student_answer": true,
    "target_section": false, "hint_section": false
  }
}
```

逐条回答规范 §7.5 E04 的三个检查：

1. **M1 评分输入是否包含 M1 权威目标？** 否。
2. **M2 评分输入是否包含 M2 权威目标？** 否。
3. **M1 与 M2 输入是否存在明确诊断条件差异？** 不存在：两次 `buildScoringPrompt` 的输出逐字节相同（928 = 928）。

同时确认了生成侧相反：验证题的生成 Prompt 含 M1，普通题不含；M1 环境的生成 Prompt 含 M1。**信息在生成之后、评分之前丢失。**

### 方法学披露

`e04-scoring-input-m2.prompt.txt` 不是生产捕获，而是用 `buildScoringPrompt` 对 M2 环境下**已持久化**的题目构造的。原因：M2 环境只执行了一次生成调用，没有执行评分调用。这不影响结论（比对对象就是 `buildScoringPrompt` 的输出，而它是纯函数），但必须写明，避免被读成“捕获了 M2 的评分请求”。

---

## 7. E05：诊断字段的结构支持

三种自然扩展形态，模型原始输出见 `results/E05_*.json` 的 `raw_reply`：

| 形态 | 增加的内容 | save | evaluate | 错误码 | 键是否存活 |
| --- | --- | --- | --- | --- | --- |
| TOPLEVEL | 顶层 `"misconception_present": true` | 200 | 422 | `invalid_assessment` | 否 |
| CRITERION | `criteria[0]."misconception_indicator": "shared_inner_list"` | 200 | 422 | `invalid_assessment` | 否 |
| NESTED | 顶层 `"diagnosis": {"verdict": ..., "indicators": [...]}` | 200 | 422 | `invalid_assessment` | 否 |

统一错误信息：`模型输出未通过评分校验，请重试。`

**判定：`UNSTRUCTURED_DIAGNOSTIC_CAPABILITY`。**

理由：规范要求检查评分输出协议能否表达五项——答案正确性（能）、指定误区表现（不能）、诊断证据充分程度（不能）、关键解释是否正确（只能作为 rubric 条目判定，不能作为“解释对不对”的独立维度）、提示辅助情况（不能）。五项里只有一项有结构，且诊断相关的全部落空。诊断信息只能存在于 `feedback` 自由文本。

**这不等于“完全没有诊断能力”。** 评分模型在自然语言里确实可能写出“学习者仍然认为浅拷贝会递归复制”——D02 的 feedback 就近似如此（“解释中的复制层级说法需要修正”）。但这种信息不可解析、不可校验、不可冻结、不可跨模型复用，因此不能作为 B3 的输入。

---

## 8. X01–X04：跨领域适用性

| 用例 | 领域 | 作答 | result | score | 证据 |
| --- | --- | --- | --- | --- | --- |
| X01 | 条件概率 | 用 `P(A\|B)/P(A)` 算出 1.8（方向混淆） | `incorrect` | 0 | `application/incorrect/0` |
| X02 | 条件概率 | 正确用贝叶斯得 0.54，并指出给的是 `P(A\|B)` | `correct` | 1 | `application/correct/0` |
| X03 | 英语时态 | 选 `lived`，称两者无区别 | `incorrect` | 0 | `application/incorrect/0` |
| X04 | 英语时态 | 选 `have lived`，说明持续到现在，但未对比一般过去时 | `partial` | 0.875 | `application/partial/0` |

观察：

1. **同一套机制在四个领域行为一致**：分数完全由 rubric 判定驱动，领域无关。这意味着 B2 的契约也必须领域无关——不能为编程单独设计一套诊断字段。
2. **X01 的 feedback 是“需要区分 P(A|B) 与 P(B|A)。”**——模型在自由文本里正确说出了误区方向，但持久化层没有这个信息。
3. **X04 拿到 0.875**：三条 rubric 权重 1/2/1，c3 `partially_met`，得 `(1 + 2 + 0.5) / 4 = 0.875`。一个“正确但未做对比”的作答接近满分，而“未做对比”恰好是该误区（可无条件互换）的反面证据缺失。分数无法表达这个差别。
4. 四个环境、四个概念、四条误区，**没有任何一次误区状态变化**，与 §3 观察 4 一致。

---

## 9. 证据完整性清单

| 规范 §7.2 要求保留 | 位置 | 数量 |
| --- | --- | --- |
| 实际请求体 | `provider-input/*.request.json` | 48 |
| 实际 Provider Prompt | `provider-input/*.prompt.txt` | 48 |
| 模型原始输出 | `provider-output/*.reply.txt` | 48 |
| 服务端校验结果 | `results/*.json`（含 `evaluate` 响应体） | 22 |
| 持久化记录 | `record-snapshots/*.record.json` | 19 |
| 最终证据事件 | `evidence-events/*.event.json` | 19 |
| 调用索引 | `provider-input/*-calls.json` | 4 |
| 运行日志 | `run.log`、`journal.json`、`summary.json` | 3 |

补充说明：

- `provider-output` 与 `provider-input` 的 `*.prompt.txt` 一一对应（各 48 份）；M2 与跨领域环境只做了生成、未做评分，因此评分 Prompt 只来自 M1 环境。
- 22 个 `results/` 对应 19 个 scripted 用例 + 3 个 E05 变体（E05 的三个变体不走 `runScriptedCase`，单独写结果）。
- 19 份记录/事件 = 19 个 scripted 用例（E05 变体在校验层即失败，没有产生 `evaluated` 记录）。

## 10. 结论

1. **表达力缺口是结构性的，不是模型能力问题。** 无论评分模型多准，当前 schema 都装不下“这条作答是否表明 M1 仍存在”。
2. **正确输出 + 错误解释可以被折分，不能被命名。** E01B = 0.5，但没有任何字段说“这是 M1”。
3. **错误答案与目标误区表现不可区分。** D06 vs D07、E01C vs E02。
4. **“证据不足”没有服务端定义。** D09 被压成 0.25，而不是 `unknown`。
5. **提示通路与误区联动在生产中都是断的。** 契约正确，写入者缺失。
6. **诊断字段无处安放。** E05 三形态全部 422，判定 `UNSTRUCTURED_DIAGNOSTIC_CAPABILITY`。
7. **跨领域一致。** 编程/概率/英语行为相同，B2 契约应领域无关。
