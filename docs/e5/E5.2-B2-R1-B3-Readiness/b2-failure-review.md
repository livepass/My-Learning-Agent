# B2 正式实验复算、失败归因与语义审核

> 全部数字从归档原始数据独立复算：`scripts/e52-b3-readiness/audit.ts`，输出 `assets/b2-audit.json`、`failure-review.json`、`indicator-audit.json`。金标未改，JSON 事后修复不计入正式成绩。

## 1. 基准复算（C01）

| 项 | E0 | E1 | E2 |
|---|---:|---:|---:|
| 普通评分准确率 | 0.958（46/48） | 0.896（43/48） | 0.958（46/48） |
| 普通评分覆盖 | 0.979（47/48） | 0.917（44/48） | 0.979（47/48） |
| 专项诊断准确率 | — | 0.854（41/48） | **0.896（43/48）** |
| 专项 Macro-F1 | — | 0.841 | 0.866 |
| 有效输出 | — | 44 | 47 |
| 无效输出 | — | 4（`invalid_json`） | 1（普通评分契约冲突） |

配对：两者都对 38，仅 E1 对 3，仅 E2 对 5，都错 2。

**共同有效样本**：E1 与 E2 都产出 verdict 的 43 条，各对 40 条——完全相同。

各诊断类别混淆矩阵见 `assets/b2-audit.json` → `C01_baseline.metrics`。E2 的 `correct_understanding` 精确率 0.875（2 个假阳性），E1 为 1.00（0 个假阳性但少召回 2 条）。

高风险假阳性（非正确理解判为正确理解）：

| 臂 | 计数 | 样本 |
|---|---:|---|
| E1 | 0/33 | — |
| E2 | **2/33** | `M_PY_01-Q_PY_02-A03`、`M_PR_01-Q_PR_02-A03` |

目标误区漏判：E1 1/16（`M_PR_01-Q_PR_02-A02`，输出无效）、E2 1/16（`M_PR_02-Q_PR_03-A03`，输出无效）。无关知识错误被归因为目标误区：两臂均 0/7。

E2 诊断可复算：48 条中 **47 条**可用生产 `evaluateDiagnosis` 从存储观察重算，verdict 与 basis 全部一致；1 条无判定（见 §2 的 `M_PR_02-Q_PR_03-A03`）。

## 2. 全部失败样本审查（C02）

12 条失败记录（E1 6 条、E2 6 条），逐条列出。完整字段见 `assets/failure-review.json`。

### 2.1 高优先级五条

**① `M_PY_01-Q_PY_02-A03`（E2 高风险假阳性）**

- 作答：「会变吧，因为它们是同一个变量？但我不太确定复制是怎么做的。」
- 金标：`partial_understanding`（属性 `ambiguous_answer`）。
- 计划：Q_PY_02，`required_min_size = 1`（必要组只含 1 个指标）。
- 观察：`cu_alias_judge` ← 「会变吧」（supported）、`cu_same_object_reason` ← 「因为它们是同一个变量？」（supported）。
- 资格：两条引文都真实存在于作答，通过。
- 推导：必要组全部满足 → R3 判 `correct_understanding`。
- **关键环节：模型观察**。引文真实，但「会变吧」和「同一个变量？」都是**带问号的推测**，紧接的「但我不太确定」被完全忽略。服务端子串校验无法发现这一点。
- 计划因素：必要组只有 1 个指标，单条引文即可满足。
- 若接 B3：会得到一次「独立正确理解」，计入修复进度。

**② `M_PR_01-Q_PR_02-A03`（E2 高风险假阳性）**

- 作答：「要用贝叶斯公式：P(患病|阳性)=0.9×0.01/0.99≈0.9%，不能直接用灵敏度。」
- 金标：`partial_understanding`。
- 观察：`cu_direction`、`cu_asymmetry` 两条 supported。
- **关键环节：模型观察**。作答写出了公式方向，但**数值算错**（0.009/0.0585≈15%，不是 0.9%），且漏掉假阳性率。模型只看到「公式方向对」就判正确理解。
- 计划因素：计划没有覆盖「数值是否正确」这一维度。
- 若接 B3：一次「独立正确理解」。

**③ `M_EN_01-Q_EN_02-A03`（E2 判误区，E1 判 partial，金标正确理解）**

- 作答：「I have finished my homework yesterday. 不过 yesterday 是明确的过去时间，这里应该用一般过去时。」
- 金标：`correct_understanding`（属性 `wrong_result_correct_reason`、`contradictory_answer`）。
- 观察：`cu_finished_time_reason` supported（后半句）；`mis_perfect_with_yesterday` supported（前半句）。
- 推导：签名组成立 → R2 优先于 R3，判 `misconception_present`。
- **关键环节：计划语义 + 推导优先级**。作答**先给出错误译句、再用中文自我纠正**。签名组只看到错误译句；`verdictFromBasis` 的 R2 优先级使签名一旦成立就压过正确理解。
- 反事实（D02）：把签名组从 `any` 改为 `all`（该组有 3 个成员，改后需 3 条同时成立）→ 签名不成立 → 判 `partial_understanding`。**未达到金标**，但消除了「明确误区」这一过度判定。
- 若接 B3：一次**错误的误区负证据**，会把已修复的误区重新激活。

**④ `M_EN_02-Q_EN_03-A04`（E2 判 partial，金标证据不足）**

- 作答：「used to 后面接动词原形。」
- 金标：`insufficient_evidence`（属性 `irrelevant_answer`）。
- 观察：只有 `cu_form_used_to` supported。
- 推导：必要组不满足，但有正向证据 → R4 判 `partial_understanding`。
- **关键环节：计划语义**。计划把「填了 used to」当成支持性正确理解；作答只说了语法规则、没有触及「状态 vs 动作」这一目标认知。
- 反事实（D02）：签名组改 `all` 不改变结果（签名本就不成立）。**需要的是修改「支持组」的语义**，本轮未做。
- 若接 B3：一次「部分理解」，不推进也不关闭——影响较小。

**⑤ `M_PR_02-Q_PR_03-A03`（E2 无输出，但专项结论本身正确）**

- 作答：「不互斥，因为 6 同时是偶数和 3 的倍数；……不过我一直觉得互斥事件就是独立事件。」
- 金标：`misconception_present`。
- 回复：JSON 合法，`diagnostic_observations.judgments` 7 条完整。
- 失败点：模型给的 `result: "partial"` 与 rubric 判定（两条均 `met`）矛盾，`validateAssessmentCandidate` 拒绝**整份评估**，诊断随之丢失。
- **关键环节：执行耦合**。独立重跑 `evaluateDiagnosis` → `misconception_present`，**与金标一致**。
- 这是本轮最重要的一条：**专项诊断被普通评分轨的失败拖累**。
- 若接 B3：本可得到的正确负证据被丢弃，误区保持 `active`——保守但浪费。

### 2.2 其余七条

| 样本 | 臂 | 金标 → 实际 | 关键环节 | 说明 |
|---|---|---|---|---|
| `M_PY_01-Q_PY_01-A03` | E1 | correct → partial | 模型观察 | 作答同时给出正确推理与错误输出，E1 判 partial；E2 判对 |
| `M_PR_01-Q_PR_02-A02` | E1 | misconception → 无效 | 输出契约 | JSON 少 1 个闭合 `}` |
| `M_PR_01-Q_PR_02-A03` | E1 | partial → 无效 | 输出契约 | 同上 |
| `M_PR_01-Q_PR_02-A04` | E1 | insufficient → 无效 | 输出契约 | 同上 |
| `M_EN_01-Q_EN_01-A04` | E1 | insufficient → 无效 | 输出契约 | 同上 |
| `M_EN_01-Q_EN_02-A03` | E1 | correct → partial | 模型观察 | 同 ③ 的作答，E1 未识别自我纠正 |
| `M_EN_02-Q_EN_04-A03` | E1 | partial → insufficient | 标注边界 | 作答含「但我不确定 He would live 行不行」，E1 判证据不足；金标为 partial，边界判断 |

## 3. 冻结计划语义审核（C03）

结构合法性：12/12 合法、目标 12/12 正确、ID 唯一、分组只引用已定义 ID、正确侧/误区侧不混组、无死指标。

语义层面的问题（结构性检查看不出来）：

| 问题 | 证据 | 影响 |
|---|---|---|
| **必要组可以只有 1 个指标** | Q_PY_02 `required_min_size = 1` | 单条引文即可判「正确理解」——`M_PY_01-Q_PY_02-A03` 的直接原因 |
| **签名组多为 `any`** | 12 份计划共 23 个签名组，20 个 `any`，3 个 `all` | 单条误区引文即可判「误区」，压过正确理解（`M_EN_01-Q_EN_02-A03`） |
| **支持组可被无关规则满足** | Q_EN_03 的 `cu_form_used_to` 只要求「填了 used to」 | `M_EN_02-Q_EN_03-A04` 被抬到 partial |
| **计划不覆盖数值/计算正确性** | Q_PR_02 | `M_PR_01-Q_PR_02-A03` 算错仍被判正确理解 |
| **计划不处理自我纠正** | Q_EN_02 | 同一作答的「先错后改」无法被表达 |

**未发现**：把普通答错直接当误区证据、无关知识纳入关键条件、指标只是重复表述（每组指标描述互不重复，逐条核对 12 份计划）。

## 4. 证据语义审核（C04）

325 条观察逐条输出到 `assets/indicator-audit.json`，字段：`case_id / indicator_id / side / judgment / form / provenance / quote / quote_in_answer / indicator_description / answer_has_hedging`。

| 项 | 数值 |
|---|---:|
| 总观察 | 325 |
| supported | 85 |
| contradicted | 34 |
| not_observed | 206 |
| 引文真实存在于作答 | **85/85 supported 与 34/34 contradicted 全部为真**（0 条不在作答） |
| 提交引文总数 | 124，全部来自作答，0 条被资格判为不合格 |

### 审核来源与局限（必须声明）

- 本审核是 **Codex 离线判断**，不是独立教育专家标注。
- 结构项（引文是否真实、是否属于该指标、是否有引文）可由服务端确定；**语义项（引文是否真的支持该判断）离线不可判定**，统一标为 `NOT_ASSESSED_OFFLINE`。
- 不形成新的正式 gold。

### 已知的语义误判（人工判读，非机器）

| 样本 | 指标 | 问题 |
|---|---|---|
| `M_PY_01-Q_PY_02-A03` | `cu_alias_judge` | 引文「会变吧」是**疑问语气**，不是断言 |
| `M_PY_01-Q_PY_02-A03` | `cu_same_object_reason` | 引文「因为它们是同一个变量？」同样带问号 |
| `M_PR_01-Q_PR_02-A03` | `cu_direction` / `cu_asymmetry` | 引文含公式但数值错误，指标只要求「方向」 |
| `M_EN_01-Q_EN_02-A03` | `mis_perfect_with_yesterday` | 引文是被自我纠正的错误译句 |

`not_observed` 的 206 条中，未发现「关键遗漏」——逐题核对，未观察的指标在作答里确实没有对应内容。

## 5. 与 `main-results.md` 的一致性

本文件独立复算的数字与 `docs/e5/E5.2-B2-B3-Main/main-results.md` 一致：E1 41/48、E2 43/48、共同有效 43 条各对 40、E2 两条高风险假阳性、325 条观察（85/34/206）。**正式结论不变**：E2 的可追溯性优势成立，诊断精度优势不成立。
