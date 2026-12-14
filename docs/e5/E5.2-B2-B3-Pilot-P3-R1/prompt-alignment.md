# 计划 Prompt 与生产契约对齐（A01–A04）

## 1. 结论

P3 的 3/3 `invalid_plan` 来自实验适配层的 Prompt 缺少生产契约中的标识符格式约束，不是模型能力、解析器或校验器问题。本轮只修改实验适配层的 `buildPlanPrompt`，不修改生产 Prompt、不修改校验器、不对模型输出做任何后处理。

## 2. A01 三处源码对照

| 位置 | 作用 | 是否要求 `indicator_id` 格式 |
|---|---|---|
| `apps/learning-agent/src/learning/question-generator.ts:379-390` | 生产环境的题目生成 Prompt（含专项诊断计划提案） | **是**：`{"indicator_id": 小写字母/数字/下划线, ...}` |
| `apps/learning-agent/src/learning/diagnostic-plan.ts:58` | 生产校验器 | **是**：`ID_PATTERN = /^[a-z0-9][a-z0-9_]*$/`，最长 48 字符 |
| `scripts/b2b3/plan-freeze.ts`（P3 版本） | 实验适配层的计划 Prompt | **否**：只写了 `"indicator_id"` 字段名 |

生产的两处是一致的：Prompt 声明格式，校验器按同一格式拒绝。实验适配层只复制了字段结构，漏掉了格式声明，模型于是按自己的习惯输出 `CU1` / `M1`。

## 3. A02 生产校验器实际约束（`validateDiagnosticPlan`）

| 约束 | 值 | 来源 |
|---|---|---|
| ID 正则 | `^[a-z0-9][a-z0-9_]*$` | `diagnostic-plan.ts:58` |
| ID 最大长度 | 48 | `MAX_DIAGNOSTIC_ID_CHARS` |
| 指标总数上限 | 12 | `MAX_DIAGNOSTIC_INDICATORS` |
| 证据组上限 | 8 | `MAX_DIAGNOSTIC_GROUPS` |
| 描述长度上限 | 400 | `MAX_INDICATOR_DESCRIPTION_CHARS` |
| 指标 ID 唯一 | 是 | `ids.has(id)` |
| 组 ID 唯一 | 是 | 同上 |
| 组内引用不得重复、不得悬空 | 是 | 组校验 |
| 正确指标必须且只能属于一个正确组 | 是 | 组覆盖校验 |
| 必须有 required 组与 signature 组 | 是 | 组存在性校验 |
| 组 purpose 必须与引用指标的 side 一致 | 是 | 混合 side 拒绝 |

P3 的三个计划在这张表里**只违反 ID 正则**。其余 11 条全部满足——B01 在内存中把 ID 小写化后，三份计划全部通过校验（见 `historical-failure-reproduction.md`）。

## 4. A03 语义约束来源

新增的「语义规则」小节逐条对应生产 Prompt（`question-generator.ts:382-389`）已有的规则，不引入实验专用的新规则：

| 实验 Prompt 规则 | 生产出处 |
|---|---|
| 至少一组 required，至少一组 signature | `question-generator.ts:383-384` |
| signature 只放能直接证明目标误区的指标 | `question-generator.ts:384` |
| 区分「明确否认」与「没采用另一种正确解法」 | `question-generator.ts:385` |
| 多条指标同时出现才算完整证据时用同一个 `matching=all` 组 | `question-generator.ts:386` |
| 每条正确指标只属于一个组 | `question-generator.ts:387` |
| supporting 组不能替代必要组 | `question-generator.ts:388` |
| 不设计只体现「答错」的指标 | `question-generator.ts:389` |
| 正确理解组只引用正确指标、误区组只引用误区指标 | `validateDiagnosticPlan` 的 side 校验 |
| 指标必须可从本次作答直接观察 | 生产「评卷时用来逐条判断的观察清单」语义 |
| 不要求无关评分项正确 | 生产「围绕正确理解」语义 |

「必要正确认知指标必须围绕题目指定的目标误区」与「缺少正确认知说明不等于存在误区」两条，是生产 Prompt 的「只针对这一条误区设计」与「不要把答错了这种笼统表现放进去」的显式化表述，用于避免 P_EN_01 类计划把「没提 would」直接判成「认为可互换」。

**没有**任何一条规则来自学习者作答、参考诊断标签或其它实验组输出。

## 5. A04 改动范围

| 文件 | 改动 |
|---|---|
| `scripts/b2b3/plan-freeze.ts` | 新增导出常量 `INDICATOR_ID_RULE`；`buildPlanPrompt` 增加「标识符格式」「结构规则」「语义规则」三节 |
| `scripts/b2b3/__tests__/p3r1.test.ts` | 新增 17 个用例（F01–F09 + B01） |
| `scripts/e52-b2b3-p3r1-cost.mts` | 本轮费用重算脚本（含历史预留） |
| `scripts/b2b3/source-manifest.ts` | 登记新脚本，清单 39 → 40 文件 |
| `scripts/b2b3/tsconfig.json` | 纳入新脚本 |

未改动：`apps/learning-agent/src/**`、`electron/**`、E0/E1 Prompt（`scripts/b2b3/arms.ts`）、`validateDiagnosticPlan`、`evaluateDiagnosis`、gold-v1、人工标注、P3 冻结计划与原始响应。

`git diff --name-only HEAD -- apps/learning-agent/src electron` 为空（`assets/test-logs/production-diff.txt`）。

## 6. 改动后 Prompt 规模

| 题目 | 旧 Prompt 字节 | 新 Prompt 字节 | 增量 |
|---|---:|---:|---:|
| P_Q_PY_01 | 1,263 | 3,331 | +2,068 |
| P_Q_PR_01 | 1,202 | 3,270 | +2,068 |
| P_Q_EN_01 | 1,323 | 3,391 | +2,068 |

新增的三节文本是固定内容，因此每道题的增量完全相同（2,068 字节，UTF-8）。3 次计划调用的输入上界合计由 3,980 增至 10,184（含每次 64 的消息封装预留），Pilot 输入上界由 23,581 增至 29,785。这是本轮 Token 预算上升的唯一原因，见 `pilot-cost-analysis.md`。

## 7. 没有做的事

- 没有把模型输出自动小写化。
- 没有放宽 `ID_PATTERN`。
- 没有重试 P3 的失败计划。
- 没有修改 P3 已归档的计划与原始响应。
- 没有针对 P_EN_01 的标签分歧设计专门规则。
