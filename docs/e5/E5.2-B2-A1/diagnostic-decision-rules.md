# 诊断状态判定规则（T02）

本文件是本轮最高优先级交付：把 B2-A 的四条交叉规则改成**互斥的优先级阶梯**，并给出可执行的证明。

原型与测试：`prototype/diagnostic-core.mts`、`prototype/run-experiments.mts`。原始产物：`assets/decision-tables/`、`assets/diagnostic-experiments/`。

> **R1 修正（`docs/e5/E5.2-B2-A1-R1/`）**：本文件 §2.2 与 §5 里 `positive_progress` 的定义已按 R1 收紧——只认**正确理解侧**且属于必要/辅助正确证据组的 qualified `supported`。本文其余结论不变；修正的复现、实验与冻结结论见 `E5.2-B2-A1-R1/final-report.md`。

---

## 1. 上一版为什么存在逻辑重叠

`docs/e5/E5.2-B2-A/diagnostic-contract-design.md` §2.4 原文：

```text
correct_understanding：所有 misconception 侧指标都不是 supported，且至少一条 correct 侧 supported。
misconception_present：至少一条 misconception 侧指标 supported。
partial_understanding：两侧各有 supported。
insufficient_evidence：两侧都没有 supported。
```

把判定写成四个谓词：

```text
C  = 至少一条 correct 侧 supported
M  = 至少一条 misconception 侧 supported
```

则四条规则是：

| 规则 | 谓词 |
| --- | --- |
| correct_understanding | C ∧ ¬M |
| misconception_present | M |
| partial_understanding | C ∧ M |
| insufficient_evidence | ¬C ∧ ¬M |

**重叠点在 C ∧ M**：它同时满足 `misconception_present`（因为 M）与 `partial_understanding`（因为 C ∧ M）。这正是独立审查指出的缺陷。

此外还有第二个问题：`insufficient_evidence` 被定义为“两侧都没有 supported”，这意味着**任何一条模型声称 supported 的观察**都能把状态从“证据不足”推向确定诊断——包括没有原文引文的观察。上一版把引文规则写在别处（§3），没有进入判定谓词，因此“有 supported 但无引文”会静默产生确定诊断。

**第三个问题**（审查未点名，但同源）：`correct_understanding` 只要求“至少一条 correct 侧 supported”。若一条正确指标被支持、其余全部 not_observed，仍判正确理解——这就是“正确理解的必要证据定义不足”。

---

## 2. 修正后的语义

### 2.1 指标语义（不变，但明确“否认 ≠ 理解”）

| 侧 | supported | contradicted | not_observed |
| --- | --- | --- | --- |
| correct_understanding | 作答体现了这条正确理解 | 作答明确反对它 | 作答没提到 |
| misconception | 作答明确体现这条误区 | 作答明确否认它 | 作答没提到 |

**没有提到某种误区，不等于已经否认该误区；否认某种误区，也不等于具备正确理解。** 这两条在下面的规则里都有直接体现。

### 2.2 三个推导量

判定不再直接看“两侧有没有 supported”，而是先算三个布尔量：

| 量 | 定义 |
| --- | --- |
| `signature_satisfied` | 至少一个 `misconception_signature` 证据组被满足 |
| `all_required_satisfied` | **全部** `required_correct_understanding` 证据组被满足 |
| `positive_progress` | 至少一条**正确理解侧**、且属于**必要或辅助正确证据组**的 qualified `supported` 观察 |

“组被满足”的定义见 `required-evidence-contract.md` §3：组内 `matching: "any"` 要求至少一条指标是 qualified supported，`"all"` 要求全部是 qualified supported。

“有资格”的定义见 `evidence-provenance-contract.md`：只有 `verbatim_quote` 且子串校验通过才算 qualified；`semantic_paraphrase`、`model_inference` 是 weak；`contradicted` 不计入 `positive_progress`。

**`positive_progress` 只来自正确理解侧（R1 修正）。** 误区侧的 `supported`——包括不属于任何组的非关键误区指标——一律不计入。原因：`positive_progress` 的字面含义是“学习者已经在正确方向上前进”，而“表现出误区”不是前进。若把误区侧 `supported` 也计入，一份**没有任何正确理解证据**、只体现了一条非关键误区表现的作答会被判 `partial_understanding`，这既高估了理解，也把“出现误区”误写成“部分理解”。原始复现见 `E5.2-B2-A1-R1/assets/experiments/a1-defect-reproduction.json`。

### 2.3 优先级阶梯（互斥）

```text
第 1 级  输入与证据有效性
         题目无计划 → not_assessed
         计划非法 / 题目或版本不匹配 / 作答身份不匹配 / 输出结构非法 / 引文越权
             → 拒绝（invalid_assessment 类），不产生 verdict
         作答为空 → insufficient_evidence（不进入第 2–5 级）

第 2 级  signature_satisfied = true
         → misconception_present        （优先于普通正确性）

第 3 级  signature_satisfied = false ∧ all_required_satisfied = true
         → correct_understanding

第 4 级  signature_satisfied = false ∧ all_required_satisfied = false ∧ positive_progress = true
         → partial_understanding

第 5 级  其余
         → insufficient_evidence
```

**为什么第 2 级优先**：学习者可能得出正确结论，但解释里仍明确体现指定误区。L07 全文 p.994 复述的 Tamir (1990) 结果（选对者未必能给出正确理由）与 L04 摘要（教学成功后仍残留误区）都支持这一点。把它降成 `partial` 等于把“仍然存在的指定误区”平均掉，而这正是本轮要避免的。

**为什么第 3 级要求全部必要组**：单条正确指标不能证明“完整理解”。见 `required-evidence-contract.md` §2 的浅拷贝案例（C1 外层独立、C2 内层共享，缺一不可）。

**为什么第 5 级是补集而不是另一个谓词**：第 1–4 级已经把 `signature` 与 `all_required` 的四种组合全部分配（见 §3.1），因此“其余”就是 `¬signature ∧ ¬all_required ∧ ¬positive_progress`。写成一个补集而不是一个新条件，是互斥性的结构性保证。

---

## 3. 互斥性证明

### 3.1 布尔空间穷举（8 种组合）

三个布尔量共 8 种组合。判定函数只依赖这三个量（`verdictFromDerived` 的输入就是 `Derived`），因此只要 8 种组合各自唯一映射，就证明了在**任意**判定向量上都互斥。

| signature | all_required | positive | verdict |
| --- | --- | --- | --- |
| false | false | false | insufficient_evidence |
| false | false | true | partial_understanding |
| false | true | false | correct_understanding |
| false | true | true | correct_understanding |
| true | false | false | misconception_present |
| true | false | true | misconception_present |
| true | true | false | misconception_present |
| true | true | true | misconception_present |

来源：`assets/decision-tables/boolean-space.json`，由 `run-experiments.mts` 生成。8 行，每行一个 verdict，无空缺。

**结构性论证**（不依赖枚举）：

- 第 2 级与第 3 级的条件分别是 `S` 与 `¬S ∧ R`，互斥。
- 第 4 级是 `¬S ∧ ¬R ∧ P`，与第 2 级（`S`）、第 3 级（`¬S ∧ R`）都互斥。
- 第 5 级是 `¬S ∧ ¬R ∧ ¬P`，与前三级都互斥，且是剩余空间的补集。
- 四级并集 = `S ∨ (¬S∧R) ∨ (¬S∧¬R∧P) ∨ (¬S∧¬R∧¬P)` = 全集。

因此对任意 `(S, R, P)` 恰好命中一级。

### 3.2 判定空间穷举（64 种合法判定向量）

布尔空间只证明“给定三个量时互斥”，还需要证明“任意合法判定向量都能算出三个量、且只算一次”。为此构造一个 3 指标计划（1 必要正确 / 1 辅助正确 / 1 关键误区），每个指标有 4 种可选观察：

```text
0 = supported + verbatim_quote（引文存在于作答）
1 = supported + semantic_paraphrase（弱证据）
2 = contradicted + verbatim_quote
3 = not_observed
```

4³ = 64 种合法向量，每种跑一次 `diagnose`。结果：

| verdict | 计数 |
| --- | --- |
| misconception_present | 16 |
| correct_understanding | 12 |
| partial_understanding | 9 |
| insufficient_evidence | 27 |
| **合计** | **64** |

来源：`assets/decision-tables/exhaustive-judgment-space.json`。**没有一行被拒绝，也没有一行产生第二个 verdict。**

可达性检查：64 行里实际出现 5 种布尔组合，`(F,T,F)`、`(T,F,F)`、`(T,T,F)` 三种组合在 3 指标结构里不可达（因为 `all_required=true` 必然意味着该必要指标是 qualified supported，从而 `positive_progress=true`；`signature=true` 同理）。这不影响互斥性：不可达的组合在布尔表里仍有唯一映射。

### 3.3 两条禁止的重叠，直接检验

规范 §10 明确禁止：

1. 同时满足 `correct_understanding` 与 `partial_understanding`。
2. 同时满足 `misconception_present` 与 `correct_understanding`。

在 64 行里直接查：

- `signature=true ∧ all_required=true` 的 4 行，verdict **全部**是 `misconception_present`（没有一行是 `correct_understanding`）。
- `all_required=true ∧ signature=false` 的 12 行，verdict **全部**是 `correct_understanding`（没有一行是 `partial_understanding`）。

断言名：`G06-misconception-priority`、`G06-exhaustive-one-verdict`。见 `assets/diagnostic-experiments/summary.json`。

### 3.4 非法输入一律拒绝

规范要求“对无效输入必须拒绝或进入明确的异常路径，不允许静默降级”。原型里每条非法输入都有专属拒绝码：

| 情形 | 拒绝码 |
| --- | --- |
| 计划悬空引用 / 指标重复 id / 指标跨组 / 组目的与指标侧别不一致 / 无必要组 / 无 signature 组 / 超上限 | `INVALID_PLAN` |
| 计划与题目 id / 版本 / 题型不一致 | `PLAN_QUESTION_MISMATCH` |
| 模型声称在评另一份作答 | `ATTEMPT_MISMATCH` |
| 计划的 `misconception_id` 与服务端权威目标不一致 | `MODEL_MISCONCEPTION_ID` |
| 缺指标判定 / 重复指标判定 / 越界指标 | `MISSING_INDICATOR` / `DUPLICATE_INDICATOR` / `UNKNOWN_INDICATOR` |
| 判定值或证据形式非法 / 有结论但无引文 / paraphrase 带引文 | `MALFORMED_OUTPUT` / `INVALID_FORM` |
| `not_observed` 带引文 | `NOT_OBSERVED_WITH_QUOTE` |
| 模型自报 verdict 与服务端推导不一致 | `VERDICT_MISMATCH` |

**引文不存在、引文超长**这两种不是“拒绝”，而是**降级**：该条判定变成 `not_observed` 并记录原因（`quote_mismatch` / `quote_too_long`）。理由：引文不存在时，正确的结论是“这条观察不成立”，而不是“整份作答无法诊断”。降级后的判定没有资格，永远不会推动确定诊断。

### 3.5 `positive_progress` 来源的定点检验（R01–R08）

§3.1 与 §3.2 证明的是“给定三个布尔量时互斥”，它们**不能**证明 `positive_progress` 算得对：如果来源定义错了，三个布尔量本身就已经错，互斥性仍然成立。R1 因此新增 8 个定点用例，专门检验来源。

计划结构：2 个必要正确组（`g_req_a` / `g_req_b`）、1 个辅助正确组（`g_sup`）、1 个关键误区组（`g_sig`），另有一条**不属于任何组**的非关键误区指标 `m_aux`。

| 用例 | 判定向量（摘要） | 期望 verdict | 检验什么 |
| --- | --- | --- | --- |
| R01 | 只有 `m_aux` supported（带真引文），其余 not_observed | `insufficient_evidence` | 误区侧非关键证据**不能**驱动 partial |
| R02 | 只有 `c_req_a` supported | `partial_understanding` | 必要组未全满足但有正确侧进展 |
| R03 | 只有 `m_sig` supported | `misconception_present` | signature 优先级 |
| R04 | `c_req_a` + `c_req_b` + `m_sig` 全 supported | `misconception_present` | 正确证据不覆盖 signature |
| R05 | `c_req_a` + `c_req_b` supported，`m_sig` contradicted | `correct_understanding` | 全部必要组满足 |
| R06 | 只有 `c_req_a` supported，但形式是 paraphrase | `insufficient_evidence` | paraphrase 不能单独支撑确定诊断 |
| R07 | 只有 `c_sup` supported | `partial_understanding` | 辅助正确证据提供进展 |
| R08 | `c_req_a` contradicted，其余 not_observed | `insufficient_evidence` | contradicted 不计入正面进展 |

原始输入、逐指标判定、资格结果、三个布尔量、最终 verdict 与决策路径见 `E5.2-B2-A1-R1/assets/experiments/R01-R08.json`。A1 旧代码在 R01 上返回 `partial_understanding`，复现见同目录 `a1-defect-reproduction.json`。

**R02 与 R05 必须用两个必要组才可区分**：若计划只有一个必要组，R02（只满足它）会直接满足 `all_required_satisfied` 而成为 `correct_understanding`，与 R05 无法区分。这也是“必要证据不完整”这一档必须由多个组表达的原因。

---

## 4. 混合证据（规范 §4.6）

```text
正确理解证据 supported（C1）
+ 误区关键证据 supported（M1）
```

**判 `misconception_present`，不折中成 `partial`。**

- 第 2 级优先于第 3 级，所以 `signature=true` 时无论必要正确证据是否完整，都判 `misconception_present`。
- 正确理解证据**不被丢弃**：它仍然记录在 `judgments[]` 与 `basis.satisfied_groups` 里，作为“部分知识已经形成”的附加信息，供 B3 与前端展示使用。
- 实例：D14。作答同时包含“外层是新列表”（正确）与“内层也被复制”（误区），结果是 `misconception_present`，且 `satisfied_groups` 含 `g_outer`。见 `assets/diagnostic-experiments/D11-D17.json` 的 `D14` 用例。

这条设计同时满足规范的两个要求：不忽略学习者的进步，也不把仍然存在的指定误区认定为已纠正。

---

## 5. 五个状态的区分（规范 §4.5）

| 状态 | 含义 | 由哪一级产生 |
| --- | --- | --- |
| `correct_understanding` | 全部必要正确理解证据组满足，且无误区关键证据 | 第 3 级 |
| `misconception_present` | 误区关键证据组满足（且由合格引文支撑） | 第 2 级 |
| `partial_understanding` | 有合格的**正确理解侧**正面证据，但必要组未全满足、也无关键误区证据 | 第 4 级 |
| `insufficient_evidence` | 没有合格的正确理解侧正面证据，或作答为空 | 第 5 级 / 第 1 级 |
| `not_assessed` | 没有适用的专项诊断标准（历史题目） | 第 1 级（无计划） |

`not_assessed` **不是第五种认知结果**，而是“没有进行专项诊断”的兼容状态。它绝不能退化为 `insufficient_evidence`——后者是“有标准但证据不够”，前者是“没有标准”。

**没有观察到某条误区，不等于这条误区已经被纠正。** 第 5 级（`insufficient_evidence`）专门承载“既没有正确理解证据、也没有误区证据”的作答。把它读成“误区消失”会让 B3 在没有任何证据的情况下推进修复状态，因此契约明确禁止这种解释（见 `diagnostic-contract-final.md` §7）。

---

## 6. 矛盾与异常输入（规范 §4.7）

规范列出八种情形。逐个给出处理：

| 情形 | 处理 | 归类 |
| --- | --- | --- |
| 同一指标同时 supported 与 contradicted | 不可能：判定向量要求每个指标恰好一条，重复即 `DUPLICATE_INDICATOR` | `invalid_assessment` |
| 必要证据组引用不存在的指标 | 计划校验失败 | `invalid_assessment` |
| 同一指标属于冲突的必要证据组 | 计划校验失败（一个指标只能属于一个组） | `invalid_assessment` |
| 模型 verdict 与服务端推导不一致 | 整体拒绝 | `invalid_assessment` |
| 必要误区证据没有有效原文引用 | 该条降级为 not_observed，可能落到 `insufficient_evidence` | 降级，不是拒绝 |
| 正确理解证据缺少关键解释 | 必要组不满足，落到 `partial` 或 `insufficient` | 正常诊断 |
| 两侧指标全部 not_observed | `insufficient_evidence` | 正常诊断 |
| 普通分数与专项诊断方向相反 | 服务端不裁决，标 `inconsistent` | `inconsistent` 标记 |

三条原则：

1. **`invalid_assessment` 不等于 `insufficient_evidence`。** 前者是“这份输出不能用”，后者是“这份输出能用，但证据不够”。不得把所有异常都降级为正常诊断结果。
2. **`inconsistent` 不改变任何一方的值。** 普通 `result` 与诊断 `verdict` 都保留原值，只加标记（见 `diagnostic-contract-final.md` §6）。
3. **降级必须留痕。** 每条降级的判定都带 `qualification` 文本，验证统计里单独计数。

---

## 7. 与上一版的差异清单

| 项 | 上一版 | 本版 | 原因 |
| --- | --- | --- | --- |
| 判定结构 | 四条并列谓词 | 五级优先级 + 三个布尔量 | 消除 C∧M 重叠 |
| `correct_understanding` 条件 | 至少一条 correct supported | **全部**必要组满足 | 修正“必要证据定义不足” |
| 引文是否进入判定 | 否（写在别处） | 是（只有 qualified supported 计数） | 防止无引文的 supported 推动诊断 |
| 否认误区的作用 | 未定义 | `contradicted` 不计入正面证据 | 区分“否认”与“理解” |
| 非法输入 | 未系统处理 | 九类拒绝码 + 两类降级 | 禁止静默降级 |
| 混合证据 | 折成 partial | `misconception_present` + 保留正确证据 | 规范 §4.6 |

---

## 8. 未验证的部分

1. **三个布尔量的可计算性依赖模型给出的判定。** 模型是否会把“没提”误报成“supported”，本轮没有真实模型数据。
2. **`positive_progress` 的粒度是“任意一条”**，没有加权。是否应该区分“关键辅助证据”与“边缘辅助证据”，需要真实数据决定；本轮不引入权重，避免无依据的数值。
3. **`contradicted` 完全不参与判定。** 这是保守选择：明确否认误区会落到 `insufficient_evidence`（D15），而不是 `correct_understanding`。这个选择符合“否认 ≠ 理解”，但可能让“只说了‘我懂，不是那样’”的作答被判证据不足。是否可接受，需要真实样本评估。
