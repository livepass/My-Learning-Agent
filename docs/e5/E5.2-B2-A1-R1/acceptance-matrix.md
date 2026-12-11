# 验收矩阵（R1）

判定口径：`PASS` / `FAIL` / `NOT_VERIFIED` / `BLOCKED`。

**结论：G01–G12 共 12 项全部 `PASS`，0 项 `FAIL`，0 项 `NOT_VERIFIED`，0 项 `BLOCKED`。** “全部 PASS”只说明本轮要求的修正与检验都做了，**不说明机制有效**——真实模型侧的未验证项列在 §2。

---

## 1. 逐项判定

| 门禁 | 验收内容 | 判定 | 证据 |
| --- | --- | --- | --- |
| G01 | Git 基准与历史研究基线明确 | **PASS** | `baseline-audit.md` §1；`assets/git/refs.txt`（origin/main `4c21b7e` tree `0bf68209`；A1 `2ab059e` tree `96febd9`） |
| G02 | 未修改生产代码 | **PASS** | `git diff --name-only 4c21b7e HEAD -- apps/ electron/ package.json package-lock.json` 返回 0 行 |
| G03 | `positive_progress` 只取正确理解侧、属于必要/辅助正确组 | **PASS** | `diagnostic-evidence-qualification.md` §1；`diagnostic-core.mts` `derive()`；R01 / R07 |
| G04 | 误区侧辅助指标不驱动 partial | **PASS** | R01 → `insufficient_evidence`；`G06-wrong-side-cannot-partial`（9 行全非 partial） |
| G05 | R01–R08 八个定点用例全部符合期望 | **PASS** | `assets/experiments/R01-R08.json`，8/8；`assertions.json` 中 `R01`–`R08` 全 ok |
| G06 | 每个用例保留完整原始材料 | **PASS** | 每条含 `input` / `raw_model_output` / `server_derived`（含三个布尔量与 `positive_sources`）/ `quote_check` / `decision_path` |
| G07 | 重跑布尔空间 8 行、判定空间 64 行 | **PASS** | `assets/decision-tables/boolean-space.json`（8 行）、`exhaustive-judgment-space.json`（64 行），无拒绝、无第二 verdict |
| G08 | 合法判定组合仍互斥 | **PASS** | 64 行每行唯一 verdict；分布 16/12/9/27 与 A1 一致 |
| G09 | D11–D17、引文异常、M1/M2 身份无回归 | **PASS** | `assets/experiments/regression-D11-D17.json`；D00/D11–D15 6/6、D16 2/2、D17 8/8 |
| G10 | 运行时 schema 校验覆盖规范列出的 12 类情形 | **PASS** | `runtime-schema-validation.md` §2；`schema-tests.json` S01–S15 全部按期望拒绝 |
| G11 | 五份 A1 文档补入八条结论 | **PASS** | `contract-freeze.md` §2 的逐份落点表 |
| G12 | 原始材料完整且可复算 | **PASS** | 两个脚本可重跑；M1/M2 id 由 `createMisconceptionId` 复算一致；无真实学习者数据 |

---

## 2. 未验证事项（不参与 G01–G12 判定）

| # | 事项 | 状态 | 说明 |
| --- | --- | --- | --- |
| N01 | 真实模型是否会把“没提”误报为 `supported` | `NOT_VERIFIED` | 无真实模型调用 |
| N02 | 模型是否大量产出“不属于任何组的误区指标”（R01 的触发形态） | `NOT_VERIFIED` | 本轮无数据 |
| N03 | `supporting` 组是否被滥用，导致 `partial` 泛滥 | `NOT_VERIFIED` | 沿用 A1 的 N06 |
| N04 | `MAX_EVIDENCE_CHARS = 200` 是否合适 | `NOT_VERIFIED` | 草案值，需真实作答长度分布 |
| N05 | 引文“真但语义读反”的发生率 | `NOT_VERIFIED` | D17-2 已复现，无防线 |
| N06 | 计划语义质量能否自动检查 | `NOT_VERIFIED` | 运行时校验只查结构 |
| N07 | 跨领域（数学、英语）是否同样可用 | `NOT_VERIFIED` | 只有编程领域有实验 |
| N08 | 修正后的 `positive_progress` 在真实样本上的分布 | `NOT_VERIFIED` | 无真实样本 |

---

## 3. 特殊要求的逐条回应

| 规范要求 | 回应 |
| --- | --- |
| §3.1 不得直接照抄伪代码 | 原型按“正确侧 + 组目的 + qualified + supported”四重条件实现，并新增 `positive_sources` 审计字段；伪代码里没有这一字段 |
| §3.2 必要/辅助/非关键误区三档 | R02（必要之一）/ R07（辅助）/ R01（非关键误区）分别验证；R01 是“不推进”的那一档 |
| §3.3 每个用例保留完整原始材料 | 见 G06 |
| §3.4 重跑 8 / 64 / D11–D17 / 引文 / M1M2 | 见 G07–G09；全部一致 |
| §3.5 运行时校验不得只靠 TS | `validatePlan(input: unknown)`，15 条用例；另加 `S00` 防过严 |
| §4 八条结论写入五份文档 | 见 G11 |
| §5 生产代码 0 变更 | 见 G02 |

---

## 4. 与 A1 验收矩阵的关系

A1 的 G01–G25 仍然有效，本轮**不回溯改写**它们；R1 只在 `E5.2-B2-A1/acceptance-matrix.md` 里给 G06 / G10 / G20 补了依据说明，并新增 §1.1 的 R1-G01–G05 对照。

对应关系：

| A1 门禁 | R1 门禁 | 关系 |
| --- | --- | --- |
| G06 诊断状态互斥 | G07 + G08 | R1 补上“布尔量本身算得对”这一层 |
| G09 / G10 引文资格 | G09（D17 全组） | 无变化 |
| G20 数据契约完整 | G03 + G10 | R1 补 `positive_sources` 与运行时校验 |
| G25 生产代码未修改 | G02 | 无变化 |

---

## 5. 一句话总结

12/12 `PASS` 说明**本轮要求的修正、定点检验与文档同步都已完成且自洽**；N01–N08 的 `NOT_VERIFIED` 是进入生产实现前必须由真实模型实验回答的问题。修正改变了 R01 这一形态的行为，**没有改变任何既有结论**。
