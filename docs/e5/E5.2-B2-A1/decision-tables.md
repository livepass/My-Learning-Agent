# 完整互斥决策表（T08）

本文件是本轮核心交付的可读版本。机器可读版本在 `assets/decision-tables/`：

- `boolean-space.json` — 三个推导量的 8 种组合
- `exhaustive-judgment-space.json` — 64 种合法判定向量
- `joint-matrix.json` — 普通评分 × 专项诊断的 20 种组合

生成脚本：`prototype/run-experiments.mts`。所有表格由代码生成，不是手写。

---

## 1. 输入校验规则

| # | 条件 | 结果 | 拒绝码 |
| --- | --- | --- | --- |
| I01 | 题目无冻结计划 | `not_assessed` | — |
| I02 | 计划字段非法（缺字段 / 越界 / 版本错） | 拒绝 | `INVALID_PLAN` |
| I03 | 计划引用不存在的指标 | 拒绝 | `INVALID_PLAN` |
| I04 | 同一指标属于多个组 | 拒绝 | `INVALID_PLAN` |
| I05 | 组目的与指标侧别不一致 | 拒绝 | `INVALID_PLAN` |
| I06 | 无必要组 / 无 signature 组 | 拒绝 | `INVALID_PLAN` |
| I07 | 指标数 > 12 / 组数 > 8 | 拒绝 | `INVALID_PLAN` |
| I08 | 计划与题目 id / 版本 / 题型不一致 | 拒绝 | `PLAN_QUESTION_MISMATCH` |
| I09 | 计划 `misconception_id` ≠ 服务端权威目标 | 拒绝 | `MODEL_MISCONCEPTION_ID` |
| I10 | 模型 `attempt_id` ≠ 当前 attempt | 拒绝 | `ATTEMPT_MISMATCH` |
| I11 | 模型输出无 `judgments` | 拒绝 | `MALFORMED_OUTPUT` |
| I12 | 作答去空白后为空 | `insufficient_evidence` | — |

---

## 2. 指标有效性规则

| # | 条件 | 结果 |
| --- | --- | --- |
| V01 | `indicator_id` 不在计划内 | 拒绝 `UNKNOWN_INDICATOR` |
| V02 | 同一 `indicator_id` 判两次 | 拒绝 `DUPLICATE_INDICATOR` |
| V03 | 计划内某指标无判定 | 拒绝 `MISSING_INDICATOR` |
| V04 | `judgment` 不在三值内 | 拒绝 `MALFORMED_OUTPUT` |
| V05 | `form` 不在四值内 | 拒绝 `INVALID_FORM` |
| V06 | `judgment = not_observed` 但 `form ≠ not_observed` 或带引文 | 拒绝 `NOT_OBSERVED_WITH_QUOTE` |
| V07 | `judgment ≠ not_observed` 但 `form = not_observed` | 拒绝 `INVALID_FORM` |
| V08 | `verbatim_quote` 但无引文 | 拒绝 `INVALID_FORM` |
| V09 | `semantic_paraphrase` / `model_inference` 带引文 | 拒绝 `INVALID_FORM` |

---

## 3. 证据资格规则

| # | 条件 | 资格 | 说明 |
| --- | --- | --- | --- |
| Q01 | `verbatim_quote`，引文非空、≤200 字符、是当前作答子串 | **qualified** | 唯一可支持确定诊断的形式 |
| Q02 | `verbatim_quote`，引文不在当前作答 | **none**（降级为 not_observed） | 记 `quote_mismatch` |
| Q03 | `verbatim_quote`，引文 > 200 字符 | **none**（降级） | 记 `quote_too_long` |
| Q04 | `semantic_paraphrase` | **weak** | 永不满足任何证据组 |
| Q05 | `model_inference` | **weak** | 同上 |
| Q06 | `not_observed` | **none** | 不产生正向结论 |

**降级不是拒绝**：Q02/Q03 只让该条判定失去资格，其余判定照常参与推导。

---

## 4. 必要证据组规则

| 组类型 | 满足条件 | 对 verdict 的作用 |
| --- | --- | --- |
| `required_correct_understanding` | `any`：组内至少一条 qualified supported；`all`：全部 qualified supported | 全部组满足 → `all_required_satisfied = true` |
| `supporting_correct_understanding` | 同上 | 不影响 verdict 条件，只提供 `positive_progress` |
| `misconception_signature` | 同上 | 任一满足 → `signature_satisfied = true` |

组间关系恒为 AND（required 组）、OR（signature 组）、无约束（supporting 组）。

---

## 5. 状态推导优先级（冻结）

| 级 | 条件 | verdict |
| --- | --- | --- |
| R1 | 见 §1 | 拒绝 / `not_assessed` / `insufficient_evidence`（空作答） |
| R2 | `signature_satisfied` | `misconception_present` |
| R3 | `¬signature ∧ all_required_satisfied` | `correct_understanding` |
| R4 | `¬signature ∧ ¬all_required ∧ positive_progress` | `partial_understanding` |
| R5 | 其余 | `insufficient_evidence` |

### 5.1 布尔空间完整表（8 行）

| signature | all_required | positive | verdict |
| --- | --- | --- | --- |
| F | F | F | insufficient_evidence |
| F | F | T | partial_understanding |
| F | T | F | correct_understanding |
| F | T | T | correct_understanding |
| T | F | F | misconception_present |
| T | F | T | misconception_present |
| T | T | F | misconception_present |
| T | T | T | misconception_present |

**互斥性**：8 行各一个 verdict。结构性论证见 `diagnostic-decision-rules.md` §3.1。

### 5.2 判定空间完整表（64 行，节选）

完整表在 `assets/decision-tables/exhaustive-judgment-space.json`。结构：

```text
3 指标：c_req（必要正确）、c_sup（辅助正确）、m_sig（关键误区）
每指标 4 选项：0=supported+verbatim, 1=supported+paraphrase, 2=contradicted+verbatim, 3=not_observed
4³ = 64 行
```

分布：

| verdict | 行数 |
| --- | --- |
| misconception_present | 16 |
| correct_understanding | 12 |
| partial_understanding | 9 |
| insufficient_evidence | 27 |
| 合计 | 64 |

代表行：

| c_req | c_sup | m_sig | verdict | 说明 |
| --- | --- | --- | --- | --- |
| 0 | 0 | 0 | misconception_present | 全 supported + 关键误区 → 优先判误区 |
| 0 | 0 | 3 | correct_understanding | 必要 + 辅助正确，无误区 |
| 0 | 3 | 3 | correct_understanding | 必要组满足即可；辅助未观察不影响判定 |
| **3** | **0** | **3** | **partial_understanding** | **只有辅助正确证据，必要组未满足 → 不能判正确理解** |
| 1 | 1 | 1 | insufficient_evidence | 全是 paraphrase，弱证据不计数 |
| 2 | 2 | 2 | insufficient_evidence | 全是 contradicted，无正面证据 |
| 3 | 3 | 3 | insufficient_evidence | 全未观察 |
| 0 | 3 | 2 | correct_understanding | 误区被明确否认，必要正确满足 |
| 3 | 3 | 0 | misconception_present | 只有误区关键证据 |

---

## 6. 矛盾组合处理

| 情形 | 处理 | 归类 |
| --- | --- | --- |
| 同一指标同时 supported 与 contradicted | 不可能（V02 拒绝重复） | `invalid_assessment` |
| 必要组引用不存在指标 | 拒绝 | `invalid_assessment` |
| 指标属于冲突的必要组 | 拒绝 | `invalid_assessment` |
| 模型 verdict ≠ 服务端推导 | 拒绝 | `invalid_assessment` |
| 必要误区证据无有效引文 | 降级，可能落到 `insufficient` | 正常诊断 |
| 正确理解证据缺关键解释 | 必要组不满足 → `partial` / `insufficient` | 正常诊断 |
| 两侧全 not_observed | `insufficient_evidence` | 正常诊断 |
| 普通分与诊断方向相反 | 保留双方，标 `inconsistent` | `inconsistent` |

**原则**：`invalid_assessment` ≠ `insufficient_evidence`。前者是“输出不能用”，后者是“输出能用但证据不够”。

---

## 7. 普通评分 × 专项诊断联合矩阵

| 普通 | 诊断 | 允许 | inconsistent | 学习者看到什么 |
| --- | --- | --- | --- | --- |
| correct | correct_understanding | 是 | 否 | “答对了，解释也对。” |
| correct | misconception_present | 是 | 否 | “结论对，但解释里仍有这条误解。” |
| correct | partial_understanding | 是 | 否 | “结论对，解释只对了一半。” |
| correct | insufficient_evidence | 是 | 否 | “答案对，但没看到能判断理解的解释。” |
| correct | not_assessed | 是 | 否 | 不显示诊断 |
| partial | correct_understanding | 是 | 否 | “理解是对的，但答案还不完整。” |
| partial | misconception_present | 是 | 否 | “部分正确，但仍有这条误解。” |
| partial | partial_understanding | 是 | 否 | “部分理解。” |
| partial | insufficient_evidence | 是 | 否 | “部分正确，但看不出是否理解。” |
| partial | not_assessed | 是 | 否 | 不显示诊断 |
| incorrect | correct_understanding | 是 | **是** | 显示两者，标注需复核 |
| incorrect | misconception_present | 是 | 否 | “答错了，而且正是这条误解。” |
| incorrect | partial_understanding | 是 | 否 | “答错了，但有部分正确认识。” |
| incorrect | insufficient_evidence | 是 | 否 | “答错了，但看不出是不是这条误解。” |
| incorrect | not_assessed | 是 | 否 | 不显示诊断 |
| unknown | 任意 | 是 | 否 | 只显示诊断（普通分不可用） |

完整机器可读版：`assets/decision-tables/joint-matrix.json`（20 行）。

**只有 `incorrect × correct_understanding` 一行标 `inconsistent`。** 理由：普通评分说“错”，诊断说“理解”，两者方向相反；服务端不裁决，保留双方供复核。

---

## 8. 历史题目兼容

| 情形 | verdict | 评分 Prompt | 诊断字段 |
| --- | --- | --- | --- |
| 无 `repair_target` | 不进入诊断路径 | 不变 | 无 |
| 有 `repair_target`，无计划 | `not_assessed` | 不变 | 有 `not_assessed`，无 `judgments` |
| 有计划 | 正常诊断 | 增加诊断分区 | 完整 |

**`not_assessed` 不得退化为 `insufficient_evidence`。** 前者是“没有标准”，后者是“有标准但证据不够”。

---

## 9. 互斥性证明摘要

| 证明 | 方法 | 结果 |
| --- | --- | --- |
| 布尔空间互斥 | 8 种组合逐一映射 | 每种唯一 |
| 判定空间互斥 | 64 种合法向量逐一诊断 | 每种唯一，无拒绝 |
| 禁止的重叠 1（correct + partial） | 查 `all_required ∧ ¬signature` 的 12 行 | 全部 `correct_understanding` |
| 禁止的重叠 2（misconception + correct） | 查 `signature ∧ all_required` 的 4 行 | 全部 `misconception_present` |
| 非法输入不静默降级 | 9 类拒绝 + 2 类降级 | 全部按预期 |

**结论**：对任意合法输入，诊断恰好产生一个 verdict；对任意非法输入，要么拒绝，要么进入明确的降级路径，没有静默降级。
