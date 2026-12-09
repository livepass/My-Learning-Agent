# 证据来源与资格契约（T04）

本文件修正 B2-A 的引文漏洞：上一版允许 `evidence_form: "paraphrase"` 不经原文子串校验，等于给模型开了一条绕过证据校验的后门。

结论先行：**只有 `verbatim_quote` 且子串校验通过，才能单独支持确定诊断。其余三种形式一律没有这个资格。**

---

## 1. 四种证据形式

| 形式 | 含义 | 能否单独支持确定诊断 | 服务端如何校验 |
| --- | --- | --- | --- |
| `verbatim_quote` | 学习者作答中的真实原文 | **可以**，但仍需语义判断 | 非空、长度 ≤ `MAX_EVIDENCE_CHARS`、是**当前 attempt.answer** 的子串 |
| `semantic_paraphrase` | 对真实作答内容的语义概括 | **不可以** | 必须**不带**引文；只记为 weak |
| `model_inference` | 模型根据上下文作出的推断 | **不可以** | 必须**不带**引文；只记为 weak |
| `not_observed` | 没有观察到对应表现 | 不适用（不产生正向结论） | 必须**不带**引文；`judgment` 必须是 `not_observed` |

“资格”（provenance）在原型里是三值：`qualified` / `weak` / `none`。只有 `qualified` 会计入 `positive_progress` 与证据组满足。

---

## 2. 为什么 `paraphrase` 不能有资格

上一版的设计是：

```ts
evidence_form?: "verbatim" | "paraphrase";  // paraphrase 不要求子串匹配
```

这有一个直接后果：模型只要声明 `paraphrase`，就能写任何它想写的内容，服务端无法区分“真实概括”与“编造”。而 `DiagnosticJudgment` 的意义正是“可校验的观察”，不是“看似合理的解释”。

L10 全文（行 818–832）的原则支持这一点：**证据的资格必须由评估者逐次建立，不能由被评者的声明替代**。模型是“被评者”这一侧的产出者，它的自我声明不构成资格。

本版的处理：

- `semantic_paraphrase` 与 `model_inference` 保留为**可记录**的形式，因为它们有诊断价值（例如模型说“学生似乎混淆了引用与值”），但它们**永远不能**满足 `misconception_signature` 组，也不能满足 `required_correct_understanding` 组。
- 它们唯一的作用是：当其他指标已有 qualified 证据时，作为补充说明保留在 `judgments[]` 里供人工复核。
- 它们**不能**推动 `positive_progress`，因此不会让一份“只有概括”的作答落到 `partial`。

---

## 3. 服务端必须检查的八项

规范 §6.4 列出八项。逐项给出实现位置与失败码：

| # | 检查 | 检查内容 | 失败码 |
| --- | --- | --- | --- |
| 1 | attempt identity | `model.attempt_id === attempt.attempt_id` | `ATTEMPT_MISMATCH` |
| 2 | question identity | `plan.question_id === question.question_id` | `PLAN_QUESTION_MISMATCH` |
| 3 | question version | `plan.question_version === question.question_version` | `PLAN_QUESTION_MISMATCH` |
| 4 | diagnostic version | `plan.diagnostic_version === "d1"` 且结果写入时带上同一版本 | `INVALID_PLAN` |
| 5 | misconception identity | `plan.misconception_id === authoritative_misconception_id`（来自 B1 冻结目标） | `MODEL_MISCONCEPTION_ID` |
| 6 | indicator identity | 每条判定的 `indicator_id` 必须在计划内，且不重复、不缺漏 | `UNKNOWN_INDICATOR` / `DUPLICATE_INDICATOR` / `MISSING_INDICATOR` |
| 7 | answer source | 引文必须是 `attempt.answer` 的子串（逐字比较，不做归一化） | 降级为 `not_observed`（不是拒绝） |
| 8 | evidence form | 形式与判定值必须自洽（见 §1） | `INVALID_FORM` / `NOT_OBSERVED_WITH_QUOTE` |

**第 5 项是本轮的一处明确加强**：模型生成的 `misconception_id` 不具有权威性。原型里如果计划里的 id 与服务端权威目标不一致，直接拒绝，而不是“以服务端为准静默覆盖”。理由：不一致说明模型理解错了目标，静默覆盖会掩盖这个错误。

**第 7 项为什么是降级而不是拒绝**：引文不存在时，正确的结论是“这条观察不成立”，不是“整份作答无法诊断”。如果整份拒绝，一份作答里只要有一条引文笔误，整次诊断就作废——这会让真实模型的可用性极低。降级保留了其他判定，同时保证这条判定不产生资格。

---

## 4. 引文的三条硬规则（修订版）

| 问题 | 上一版 | 本版 |
| --- | --- | --- |
| 引文是否必须存在于原始作答 | 必须 | **必须**，且必须是**当前 attempt** 的子串 |
| 是否允许同义概括 | 允许，标注后弱化 | **允许记录，但永远没有资格**；不得带引文，不得满足任何证据组 |
| 如何区分原文证据与模型推断 | 靠 `evidence_form` | 靠 `evidence_form` + **服务端资格判定**（模型声明不构成资格） |
| 未找到相关表达时如何处理 | 填 `not_observed` | 填 `not_observed`，**不得带引文**；带了即 `NOT_OBSERVED_WITH_QUOTE` 拒绝 |
| 如何限制引用长度 | `MAX_EVIDENCE_CHARS = 200` | 同；超长**降级**并记录 `quote_too_long` |
| 隐私风险 | 引文来自本人作答 | 同；引文不进入 logger，持久化与 `attempt.answer` 同等级保护 |

---

## 5. 八种特别验证（规范 §6.5）

原型 `run-experiments.mts` 的 D17 组逐一实现。原始结果见 `assets/diagnostic-experiments/D11-D17.json` 的 `d17_summary`。

| # | 情形 | 构造 | 服务端结果 | 说明 |
| --- | --- | --- | --- | --- |
| 1 | 引文存在，语义正确 | 引文 “只创建了一个新的外层列表” 确实在作答里 | `correct_understanding` | 正常路径 |
| 2 | 引文存在，但解释与实际语义不符 | 引文 “内层列表还是同一个对象” 确实存在，但模型把它判成“支持误区” | `misconception_present` | **服务端无法发现**。子串校验只证明来源，不证明语义 |
| 3 | 引文不存在 | 引文 “浅拷贝会复制整个对象图” 不在作答里 | `insufficient_evidence`（该条降级） | 降级路径 |
| 4 | 用 paraphrase 规避原文检查 | `m_recursive: supported, form: semantic_paraphrase` | `insufficient_evidence` | 弱证据不能触发 signature |
| 5 | 引用另一份 attempt 的回答 | 引文取自 `misconception_only` 的作答，当前作答是 `full_correct` | `insufficient_evidence`（该条降级） | 子串检查天然拦下跨作答引用 |
| 6 | 给出推断，但没有直接证据 | 两条正确指标都是 `model_inference` | `insufficient_evidence` | 推断不产生资格 |
| 7 | `not_observed` 却附带引文 | `c_outer: not_observed` 且带引文 | **拒绝** `NOT_OBSERVED_WITH_QUOTE` | 结构性错误 |
| 8 | 引文超过允许长度 | 引文是作答重复两遍（>200 字符） | `insufficient_evidence`（降级） | 超长降级 |

### 5.1 第 2 种情形必须单独说明

这是本轮**唯一一个“测试通过但结果是我们不想要的”**用例。原型断言它得到 `misconception_present`，因为服务端确实无法判断引文的语义。

**这不是 bug，是能力边界。** 规范 §6.5 明确要求“最终说明：子串验证只能证明引用来自原文，不能单独证明引用支持某项认知判断”。第 2 种情形就是这句话的实验证明。

因此：

- 本契约**不声称**“引文校验能保证诊断正确”。
- 它只声称“引文校验能保证模型没有编造引文”。
- 语义正确性只能由真实模型验证（`real-model-evaluation-plan.md`）与人工复核保证。

如果把这个用例写成“PASS 且机制正确”，就是把能力边界伪装成能力。`acceptance-matrix.md` 的 G09 会按此判定。

---

## 6. 归一化问题

上一版说“逐字比较，不做归一化”。本版维持这一选择，但明确它的代价：

| 情况 | 结果 |
| --- | --- |
| 作答是全角标点，模型引用半角 | 子串不匹配 → 降级 |
| 作答有连续空格，模型引用时压缩了 | 子串不匹配 → 降级 |
| 作答含 Unicode 组合字符，模型引用时用了预组合形式 | 子串不匹配 → 降级 |

**为什么不做归一化**：归一化会引入“什么算同一个字符”的判断，而这个判断本身可能被利用（例如把形近字归一化后，引文可以指向另一句话）。本轮选择保守：宁可降级，不做模糊匹配。

**代价**：真实模型下会有一定比例的“引文其实对、但因格式差异被降级”。这个比例必须在真实模型验证里测量（`real-model-evaluation-plan.md` §4.2 的“引文准确性”指标），如果过高，再考虑**只做空白归一化**这一最小改动。本轮不改。

---

## 7. 隐私

引文来自学习者自己的作答，回显给本人不构成新泄露。但它会被写进记录，可能进入日志。因此：

1. `answer_evidence` **不进入** `logger` 输出（AGENTS.md 的日志规范：不写入用户内容明文）。
2. 持久化时与 `attempt.answer` 同等级保护。
3. 诊断结果对外投影时，引文只回显给作答者本人，不进入任何跨学习者视图。

---

## 8. 未验证的部分

1. **真实模型的引文行为未知。** 模型可能频繁给出“近似引文”（差一个标点），导致降级率过高。本轮没有真实模型数据。
2. **`MAX_EVIDENCE_CHARS = 200` 是草案值。** 没有用真实作答长度分布校准。
3. **第 2 种情形（引文真、语义错）没有任何自动防线。** 这是本契约最大的已知缺口，只能靠人工复核与真实模型验证发现。B3 若采信诊断，必须知道这一点。
