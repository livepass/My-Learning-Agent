# 三组对照与完整分母（E04 / E05）

## 1. 评分槽状态

9 个「样本 × 臂」槽位，**7 个已执行，2 个未执行**。

| 样本 | 参考普通 | 参考诊断 | E0 | E1 普通 | E1 诊断 | E2 普通 | E2 诊断 |
|---|---|---|---|---|---|---|---|
| P_PY_01 | correct | correct_understanding | correct | correct | correct_understanding | correct | correct_understanding |
| P_PR_01 | incorrect | misconception_present | incorrect | incorrect | misconception_present | incorrect | misconception_present |
| P_EN_01 | partial | partial_understanding | **not_executed** | **not_executed** | **not_executed** | partial | misconception_present |

`not_executed` 的原因：第 11 次调用被 Token 上限拒绝（见 `pilot-results.md` §2），不是 Provider 失败，也不是计划缺失。

## 2. 普通评分一致性

只统计已执行的槽位。

| 臂 | 已执行 | 与参考一致 | 一致率 |
|---|---:|---:|---:|
| E0 | 2 | 2 | 2/2 |
| E1 普通 | 2 | 2 | 2/2 |
| E2 普通 | 3 | 3 | 3/3 |

E2 的普通评分与 E0 在三个样本上完全一致（P_PY_01 correct、P_PR_01 incorrect、P_EN_01 partial）。计划块没有干扰普通评分。

## 3. 诊断一致性

| 臂 | 已执行 | 与参考一致 | 不一致 |
|---|---:|---:|---|
| E1 诊断 | 2 | 2 | — |
| E2 诊断 | 3 | 2 | P_EN_01：E2 `misconception_present`，参考 `partial_understanding` |

E2 的 P_EN_01 与 P3 的 E1 结论相同（都判误区），所以这不是 E2 独有的偏差。样本量不足以判断哪种判断更合理。

## 4. 完整分母（关键）

本轮**不能**用「3/3」或「100%」报告任何一致性。正确的分母是：

| 指标 | 分子 | 分母 | 未执行 |
|---|---:|---:|---:|
| 计划合法 | 3 | 3 | 0 |
| E2 已执行 | 3 | 3 | 0 |
| 评分槽已执行 | 7 | 9 | 2 |
| 普通评分一致 | 7 | 7（已执行） | 2 |
| 诊断一致 | 4 | 5（已执行） | 4 |

若按完整设计的分母（9 个评分槽）报告，则普通评分覆盖 7/9、诊断覆盖 5/9。

### `plan_unavailable` 与 `not_executed` 的区分

本轮没有 `plan_unavailable`：三份计划全部 `valid`，每个样本都有 E2 计划。

`P_EN_01` 的 E0/E1 是 `not_executed`（预算拒绝），不是 `plan_unavailable`。两者在分母里都算缺失，但原因不同：前者说明预算/执行问题，后者说明计划问题。本轮只有前者。

## 5. 能得出与不能得出的结论

**能得出：**

- 计划 Prompt 修复有效：3/3 计划合法，E2 首次真实跑通。
- E2 的确定性推导在 3 个样本上都给出了与 `basis` 一致、引文可核验的结论。
- 计划块不影响普通评分（E2 与 E0 三例一致）。
- 执行保护有效：10 次调用、0 超限、0 重试、0 付费。

**不能得出：**

- E2 比 E1 更准确。只有 2 个样本同时有 E1 与 E2 诊断，且结论一致；第 3 个样本的 E1 缺失。
- E2 比 E1 更稳定或更可解释。需要全部 9 个槽位。
- 任何统计显著性。n=3。

## 6. 状态

```
PILOT_TECHNICAL_PASS_ON_PLAN_AND_E2
PILOT_INCOMPLETE_ON_CALL_BUDGET
MAIN_EXECUTION_NOT_READY
INSUFFICIENT_EVIDENCE
```
