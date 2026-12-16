# 历史失败复现（B01 / B02）

## 1. 目的

证明 P3 的 `invalid_plan` 是**可复现的、单一的**结构缺陷（`indicator_id` 大写），而不是模型能力不足、解析失败或校验器过严。

复现使用未修改的生产校验器 `validateDiagnosticPlan`，输入是 P3 归档的原始模型回复。**不发起任何真实调用**，不改写归档文件。

## 2. 归档输入

| 题目 | 归档文件 | SHA256（前 16） | 记录状态 | 指标数（正确/误区） | 证据组 |
|---|---|---|---:|---:|---|
| P_Q_PY_01 | `assets/runs/pilot-real/plans/P_Q_PY_01.json`（P3） | 见 `assets/audit/p3r1-replay.json` | `invalid_plan` | 4 / 3 | 4 |
| P_Q_PR_01 | 同上 | 同上 | `invalid_plan` | 5 / 3 | 5 |
| P_Q_EN_01 | 同上 | 同上 | `invalid_plan` | 5 / 4 | 4 |

## 3. B01 复现结果

| 题目 | 按原样重放 | 仅内存小写化后重放 |
|---|---|---|
| P_Q_PY_01 | FAIL（`indicator_id 不合法: CU1` 等 12 条 + 缺少 required/signature 组 2 条） | **PASS（0 错误）** |
| P_Q_PR_01 | FAIL（`CU1`…`MI3`、`G1`…`G5` 共 13 条 + 缺少组 2 条） | **PASS（0 错误）** |
| P_Q_EN_01 | FAIL（`CU1`…`MC4`、`G1`…`G4` 共 14 条 + 缺少组 2 条） | **PASS（0 错误）** |

「缺少 required/signature 组」不是独立缺陷：组 ID 本身不合法时，校验器无法确认组的存在与 purpose，因此连带报出。

原始记录与复现结果逐条写入 `assets/audit/p3r1-replay.json`。

### 小写化副本的用途限制

小写化副本**只在内存中构造，只用于本次诊断**：

- 不写入磁盘，不冻结，不进入任何 run 目录。
- 不用于 E2，不用于本轮 Pilot。
- 不是「修复 P3 计划」，P3 的 3 个 `invalid_plan` 结论保持不变。

它唯一的作用是回答一个问题：除 ID 大小写外，这三份计划还有没有别的结构错误。答案是**没有**。

## 4. 为什么这不是「放宽校验器」

- 校验器一行未改（`apps/learning-agent/src/learning/diagnostic-plan.ts`）。
- 生产 Prompt 早在 P3 之前就写了「小写字母/数字/下划线」（`question-generator.ts:379`）。
- 实验适配层的 Prompt 漏了这条，模型没有被告知，于是按自己的习惯输出。

修复方向只能是**把生产契约写进实验 Prompt**，而不是改模型输出或改校验器。这正是本轮 A02 的做法。

## 5. B02 回归（新 Prompt）

| 用例 | 断言 | 结果 |
|---|---|---|
| F01 | Prompt 含 ID 格式、长度、唯一性、合法与不合法示例 | PASS |
| F02 | Prompt 含 group_id 格式与证据组上限 | PASS |
| F03 | Prompt 要求引用可解析、指标单归属 | PASS |
| F04 | 生产语义规则逐条出现 | PASS |
| F05 | Prompt 不含学习者作答、提示、gold 字段、任何 pilot 题目 ID | PASS |
| F06 | 按新 Prompt 构造的计划通过校验；`matching=all` 联合签名组也通过 | PASS |
| F07 | 大写 ID / 悬空引用 / 混合 side 组 / 缺 signature 组仍被拒绝 | PASS |
| F08 | E0/E1 Prompt 未被改动（E0 无计划节，E1 正文无 `indicator_id`） | PASS |
| F09 | `apps/learning-agent/src`、`electron` 无改动 | PASS |

17/17 通过（`assets/test-logs/experiment-tests.txt`，全套 16 文件 / 250 用例）。

## 6. 结论

P3 失败的层次是**实验适配层 Prompt 与生产契约不一致**。该缺陷已通过补充 Prompt 修复，并有回归用例锁定：新 Prompt 会通过校验，非法计划仍会被拒绝，生产代码未被触碰。

是否真的修好，要由本轮 12 次真实调用验证；在拿到新计划之前，结论仍为 `PILOT_TECHNICAL_NOT_PASS`。
