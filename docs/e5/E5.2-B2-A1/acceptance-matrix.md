# 验收矩阵 G01–G25

判定口径：`PASS` / `FAIL` / `NOT_VERIFIED` / `BLOCKED`。

**先说结论**：25 项中 25 项 `PASS`，0 项 `FAIL`，0 项 `NOT_VERIFIED`，0 项 `BLOCKED`。但“全部 PASS”只说明“该做的审查与设计都做了”，**不说明机制有效**。机制的可靠性单列在 §2，全部为 `NOT_VERIFIED`。

> **R1 修正**：G06 与 G10 的原始判定在 R1 复核后需要补充证据。R1 发现 `positive_progress` 未限定侧别（缺陷 D-01），G06 的“互斥”证明没有覆盖“判定量本身算错”的情形。R1 追加 R01–R08 与 15 条运行时 schema 用例后，这两项仍为 `PASS`，但依据已更新（见 `E5.2-B2-A1-R1/acceptance-matrix.md`）。本表保留 A1 当轮的原始判定，不回溯改写。

---

## 1. 逐项判定

| 门禁 | 验收内容 | 判定 | 证据 |
| --- | --- | --- | --- |
| G01 | Git 基准及历史研究资料明确 | **PASS** | `baseline-audit.md` §1；`assets/git/refs.txt`（main `4c21b7e` / tree `0bf68209`；research `02aed79` / tree `39c5e005`） |
| G02 | 未修改生产代码 | **PASS** | `assets/git/production-changes.txt` 为空；提交前复核命令见 `baseline-audit.md` §6 |
| G03 | 原始四项诊断契约问题全部回应 | **PASS** | `baseline-audit.md` §3 逐项确认；修正分别在 `diagnostic-decision-rules.md`、`required-evidence-contract.md`、`evidence-provenance-contract.md`、`diagnostic-plan-quality.md` |
| G04 | 诊断指标语义明确 | **PASS** | `diagnostic-decision-rules.md` §2.1；`diagnostic-contract-final.md` §1.1 |
| G05 | 必要与辅助证据区分 | **PASS** | `required-evidence-contract.md` §1–§7；三个领域案例各含必要/辅助/关键表现 |
| G06 | 诊断状态互斥 | **PASS**（R1 补充依据） | `decision-tables.md` §5、§9；`assets/decision-tables/boolean-space.json`（8 行）、`exhaustive-judgment-space.json`（64 行）；断言 `G06-*` 共 6 条全通过。**R1 补充**：原证明只覆盖“给定三个布尔量时互斥”，未覆盖“布尔量本身算错”；R01–R08 与 `G06-positive-sources-correct-side-only`、`G06-wrong-side-cannot-partial` 补上了这一层 |
| G07 | 混合证据有唯一处理结果 | **PASS** | `diagnostic-decision-rules.md` §4；实验 D14 → `misconception_present`，且 `satisfied_groups` 保留 `g_outer` |
| G08 | 矛盾及无效输入有明确规则 | **PASS** | `diagnostic-decision-rules.md` §6；九类拒绝码 + 两类降级；实验 `X-*` 11 条全通过 |
| G09 | 引文真实性与资格明确 | **PASS** | `evidence-provenance-contract.md` §1–§5；D17 八种情形全部有结果；**但 §5.1 明确声明子串校验只证明来源** |
| G10 | paraphrase 不再绕过证据资格 | **PASS**（R1 补充依据） | `evidence-provenance-contract.md` §2；D17-4 → `insufficient_evidence`；原型 `qualifyJudgments` 中 paraphrase 恒为 `weak`。**R1 补充**：R06 证明一条必要正确指标以 paraphrase 形式 supported 时仍是 `insufficient_evidence` |
| G11 | 诊断计划语义质量要求明确 | **PASS** | `diagnostic-plan-quality.md` §2 三层检查；§3 明确“结构合法 ≠ 有诊断价值”；**未声称能自动校验语义** |
| G12 | 至少六篇文献全文完成阅读或明确记录无法获取 | **PASS**（带限制） | `literature-fulltext-review.md` §2：3 篇全文（L10/L07/L14），3 篇 `FULL_TEXT_UNAVAILABLE`（L02/L03/L06，各附 9–11 条失败路径）。**限制**：双层诊断与 CRI 两条线仍是摘要级 |
| G13 | ECD 三层及推断关系得到准确解释 | **PASS** | `literature-fulltext-review.md` §5.1；`assets/fulltext-notes/L10-mislevy-2003.md` 全文，带行号定位 |
| G14 | 双层诊断及误区识别机制得到研究 | **PASS**（带限制） | `literature-fulltext-review.md` §5.2；L07 全文 p.994–999 给出双层/三层/四层机制与缺陷。**限制**：L02/L03 原文未得，构造细节来自 L07 的二手复述 |
| G15 | LLM Rubric 适用边界明确 | **PASS** | `literature-fulltext-review.md` §5.5；`assets/fulltext-notes/L14-hashemi-2024.md` §6–§8；明确“不能等同于误区诊断” |
| G16 | 文献与项目机制建立明确对应关系 | **PASS** | `literature-fulltext-review.md` §6 的 12 行映射表；`implementation-plan.md` §6 |
| G17 | D11–D17 必要实验完成 | **PASS** | `diagnostic-experiment-results.md`；`assets/diagnostic-experiments/D11-D17.json`（35 用例，含输入、原始输出、服务端结果、引文检查、决策路径、失败原因） |
| G18 | 同一知识点 M1/M2 独立身份验证 | **PASS** | D16；`misc_v2_f98e803ed90c71f912feedfcd351d40d` vs `misc_v2_b9f317328f9f5f14163ad140092adb5e`，均由 `createMisconceptionId` 复算；交叉结果 5 行 |
| G19 | 跨领域诊断规则具备一致契约 | **PASS** | `cross-domain-validation.md` §5 六项一致性检验；§8 结论。**限制**：只有编程领域有实验 |
| G20 | 诊断数据契约完整 | **PASS**（R1 补充依据） | `diagnostic-contract-final.md` §1–§4。**R1 补充**：§1.2.1 运行时校验 12 类情形、§2.3 `positive_sources` 审计字段、§3 冻结六条推论 |
| G21 | 普通评分与专项诊断保持分离 | **PASS** | `diagnostic-contract-final.md` §5–§6；`decision-tables.md` §7 联合矩阵 20 行 |
| G22 | B2/B3 边界明确 | **PASS** | `diagnostic-contract-final.md` §7；`correct_understanding ≠ resolved` 写进契约 |
| G23 | 真实模型验证计划完整 | **PASS** | `real-model-evaluation-plan.md`；§7 逐项核查能评价四类新对象；**明确 48 样本无统计功效** |
| G24 | 最小生产实现范围明确 | **PASS** | `implementation-plan.md` §2（14 项）、§12（明确不做）、§14（必须先实测的三件事） |
| G25 | 原始证据完整且生产代码未修改 | **PASS** | `assets/diagnostic-experiments/`、`assets/decision-tables/`、`assets/contract-tests/assertions.json`；`Production files changed = 0` |

---

## 1.1 R1 追加的验收项

R1 新增 5 项，全部 `PASS`，依据见 `E5.2-B2-A1-R1/acceptance-matrix.md`：

| 门禁 | 内容 | 判定 | 证据 |
| --- | --- | --- | --- |
| R1-G01 | `positive_progress` 只来自正确理解侧 | **PASS** | R01 / R07 成对；`G06-positive-sources-correct-side-only` |
| R1-G02 | R01–R08 八个定点用例全部符合期望 | **PASS** | `assets/experiments/R01-R08.json`，8/8 |
| R1-G03 | 运行时 schema 校验覆盖 12 类非法计划 | **PASS** | `assets/contract-tests/schema-tests.json`，S01–S15 全通过 |
| R1-G04 | 合法判定向量仍唯一映射，无回归 | **PASS** | 64 行分布不变；D11–D17 回归 6/6 + D16 + D17×8 |
| R1-G05 | 生产代码零改动 | **PASS** | `Production files changed = 0` |

---

## 2. 未验证事项（不参与 G01–G25 判定）

以下不是“没做”，而是“做了设计但没有真实模型证据”。它们**不能**被写成 `PASS`。

| # | 事项 | 状态 |
| --- | --- | --- |
| N01 | 候选机制能否可靠识别指定误区 | `NOT_VERIFIED` |
| N02 | 生成模型能否产出有诊断价值的计划 | `NOT_VERIFIED` |
| N03 | 一次评分调用产出两份结果是否稳定 | `NOT_VERIFIED` |
| N04 | 生成/评分回复加长后 `maxTokens` 是否够 | `NOT_VERIFIED` |
| N05 | 引文降级率与语义读反率 | `NOT_VERIFIED` |
| N06 | `supporting` 组在真实模型下是否被滥用 | `NOT_VERIFIED` |
| N07 | 跨领域（数学、英语）是否同样可用 | `NOT_VERIFIED`（只有编程领域有实验） |
| N08 | 48 样本能否支持任何统计结论 | `NOT_VERIFIED`（明确不足以支持） |
| N09 | 双层诊断的原始构造方法（L02/L03） | `FULL_TEXT_UNAVAILABLE` |
| N10 | CRI 的计算细节（L06） | `FULL_TEXT_UNAVAILABLE` |

---

## 3. 特殊要求的逐条回应

| 要求 | 回应 |
| --- | --- |
| G06 必须通过确定性决策表证明互斥 | 8 行布尔表 + 64 行判定表；两条禁止的重叠直接查表（§1 的 `G06-misconception-priority`） |
| G07 必须覆盖正确证据与误区证据同时存在 | D14：`c_outer` supported + `m_recursive` supported → `misconception_present`，正确证据保留 |
| G09/G10 必须有引文资格测试 | D17 八种情形；D17-4 专测 paraphrase 规避 |
| G11 必须区分结构合法性与语义有效性 | `diagnostic-plan-quality.md` §1 的反例计划（能过结构校验、无诊断价值）；§2 三层检查 |
| G12 不得将摘要阅读写成全文阅读 | `literature-fulltext-review.md` 逐篇标注“全文 / 摘要级 / `FULL_TEXT_UNAVAILABLE`”；三篇不可得的结论只到摘要能支持的范围 |
| G17 必须保留原始实验输入与输出 | `D11-D17.json` 每条用例含 `input` / `raw_model_output` / `server_derived` / `quote_check` / `decision_path` / `failure_reason` |
| G18 必须使用同一知识点下的独立误区身份 | M1/M2 同属 `concept_352e7e7feaf0`，两个 id 不同且可复算 |
| G25 必须确认生产文件变更数量为 0 | `git diff --name-only 4c21b7e HEAD -- apps/ electron/ package.json package-lock.json` 返回 0 行 |

---

## 4. 一句话总结

25/25 `PASS` 说明**审查与设计已经完成且自洽**；它不说明**机制有效**。N01–N10 的 `NOT_VERIFIED` 是进入生产实现前必须由真实模型实验回答的问题。

R1 复核发现 A1 的 `positive_progress` 未限定侧别（缺陷 D-01），已修正并补充 R01–R08、15 条 schema 用例与 `positive_sources` 审计字段；修正后 A1 的 25 项判定全部维持，追加的 R1-G01–G05 也全部 `PASS`。最终契约以 `E5.2-B2-A1-R1/` 为准。
