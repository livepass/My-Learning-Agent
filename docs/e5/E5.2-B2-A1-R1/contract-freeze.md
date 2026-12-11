# 契约冻结

本文件把 R1 的修正并入最终契约，并列出实现阶段必须遵守与必须补上的项。

最终契约文件：`docs/e5/E5.2-B2-A1/diagnostic-contract-final.md`（R1 已就地更新，不另建平行契约）。

---

## 1. 冻结的六条推论

| # | 结论 | 契约位置 | 定点证据 |
| --- | --- | --- | --- |
| F1 | `positive_progress` 只来自正确理解侧；误区侧 `supported` 不驱动 `partial_understanding` | `diagnostic-contract-final.md` §2.3、§3 | R01 / R07；`G06-positive-sources-correct-side-only` |
| F2 | 只有全部 `required` 组满足才是 `correct_understanding`；单条必要指标不足 | 同上 §1.2、§3 R3 | R02 / R05 |
| F3 | signature 证据优先于任何数量的正确证据 | 同上 §3 R2 | R03 / R04 |
| F4 | `paraphrase` / `model_inference` 不能单独支撑确定诊断 | 同上 §2.2 | R06 / D17-4 / D17-6 |
| F5 | 没观察到误区 ≠ 误区已纠正；`insufficient_evidence` 不是“已改善” | 同上 §7 | R08 / D15 |
| F6 | `correct_understanding` ≠ `resolved`；诊断不直接修改学习者状态 | 同上 §7 | 契约不变式 2 |

## 2. 五份 A1 文档的更新

规范 §4 要求五份文档明确以下八条：

1. `positive_progress` 只来自正确理解侧；
2. 误区侧辅助指标不能驱动 partial；
3. signature 证据优先；
4. `correct_understanding` 要求全部必要正确组满足；
5. 没观察到误区 ≠ 已纠正；
6. `paraphrase` 与 `model_inference` 不能单独支撑确定诊断；
7. `correct_understanding` ≠ `resolved`；
8. 诊断不直接修改学习者状态。

逐份落点：

| 文档 | 更新位置 | 覆盖条款 |
| --- | --- | --- |
| `diagnostic-decision-rules.md` | 文首 R1 提示；§2.2 定义收紧；§3.5 新增 R01–R08 定点检验；§5 补“未观察 ≠ 已纠正” | 1, 2, 3, 5 |
| `required-evidence-contract.md` | §7.1 新增“`positive_progress` 的资格范围”；§7.2 新增“三条不可让渡的判定约束” | 1, 2, 3, 4, 5 |
| `diagnostic-contract-final.md` | §1.2.1 运行时校验；§2.3 `positive_sources`；§3 冻结六条推论；§7 补三条边界声明 | 1, 4, 5, 6, 7, 8 |
| `acceptance-matrix.md` | 文首 R1 提示；G06 / G10 / G20 补依据；§1.1 新增 R1-G01–G05；§4 补总结 | 1–5 |
| `final-report.md` | §5 补 `positive_progress` 来源；§6 补 paraphrase 边界；§9 补 R01–R08；新增 §15.1 R1 追加修正 | 1, 3, 5, 6 |

## 3. 冻结后的完整规则（一页版）

```text
输入
  plan（unknown，运行时校验 15 类）
  question{id,version,kind}
  attempt{id,answer,sha256}
  model{attempt_id,judgments[],verdict?}
  authoritative_misconception_id

R1 有效性
  plan 为 null/undefined            → not_assessed
  plan 结构非法 / 题目不匹配 / attempt 不匹配 / 输出结构非法
  / 误区身份不匹配 / 缺指标 / 重复指标 / 越界指标 / 形式非法
                                    → rejected（不产生 verdict）
  answer 为空                        → insufficient_evidence

资格（服务端判定）
  verbatim_quote 且子串命中当前作答且 ≤200 字 → qualified
  verbatim_quote 不存在 / 超长              → 降级 not_observed
  semantic_paraphrase / model_inference     → weak（不满足任何组）
  not_observed 带引文                        → rejected

三个布尔量
  signature_satisfied      = 任一 signature 组满足
  all_required_satisfied   = 全部 required 组满足（且 required 组数 ≥ 1）
  positive_progress        = 存在正确理解侧、属于 required 或 supporting 组、
                             且 qualified 的 supported

判定阶梯
  R2  signature                                  → misconception_present
  R3  ¬signature ∧ all_required                  → correct_understanding
  R4  ¬signature ∧ ¬all_required ∧ positive      → partial_understanding
  R5  其余                                        → insufficient_evidence
```

## 4. 实现阶段必须补上的项

以下不是 R1 的缺陷，而是原型刻意省略、实现时必须补齐的部分：

| # | 项 | 原因 |
| --- | --- | --- |
| I01 | `target_description_snapshot` 字段与校验 | 契约 §1 有，原型没有；服务端写入，不参与判定，但需非空与长度校验 |
| I02 | `answer_sha256` 在结果对象里落盘 | 原型计算了，但 `Diagnosis` 没有该字段；契约 §2 要求 |
| I03 | `MAX_EVIDENCE_CHARS = 200` 用真实作答长度分布校准 | 草案值 |
| I04 | `MAX_INDICATORS = 12` / `MAX_GROUPS = 8` 校准 | 草案值，无实证 |
| I05 | `matching: "all"` 是否有必要 | 三个案例都没用到；若无用应删除，避免无意义表达力 |
| I06 | 计划语义质量的三层检查如何落地 | `diagnostic-plan-quality.md` §2；运行时校验不覆盖 |
| I07 | 引文“真但语义读反”的防线 | D17-2 已复现；目前无解，需在真实模型评估里量化发生率 |

## 5. 冻结的含义与不含义

**含义**

- 判定逻辑（五级阶梯 + 三个布尔量 + 来源定义）不再变动；
- 任何实现都必须产出与 R1 原型逐位一致的 verdict；
- 任何对 `positive_progress` 来源的放宽都构成契约破坏，必须重新走一轮修正。

**不含义**

- 不表示机制已验证；
- 不表示计划能由模型稳定生成；
- 不表示 `200` / `12` / `8` 这些数字有依据；
- 不表示可以直接进入生产实现。
