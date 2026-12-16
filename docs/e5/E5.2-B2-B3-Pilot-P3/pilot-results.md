# Pilot 真实执行结果（P3）

## 状态

```
PILOT_TECHNICAL_NOT_PASS
MAIN_EXECUTION_NOT_READY
```

真实调用 **9 次**（批准 12 次），未触发停止条件，运行正常结束。三个诊断计划全部结构非法，E2 的 3 次评分因此从未发出。

## 1. 执行概览

| 项 | 值 |
|---|---|
| 运行 ID | `pilot-real` |
| Provider / Model | `bailian` / `qwen4-max` |
| 地区 | 华北2（北京） |
| 请求参数 | `max_completion_tokens 3000`、`thinking_budget 1024`、`stream false` |
| 实际调用 | **9**（计划 3 + E0 3 + E1 3） |
| 未发出 | 3（E2 评分，计划非法） |
| 状态 | 9 次全部 `ok` / `finish_reason=stop` |
| 未知结果 | 0 |
| 停止 | 未触发 |

## 2. 关键失败：三个计划结构非法

三个计划都返回了完整、格式良好的 JSON，但 `indicator_id` 使用大写（`CU1`、`M1`、`MI1`、`MC1`），而服务端校验要求 `^[a-z0-9][a-z0-9_]*$`。

```
P_Q_PY_01: invalid_plan — 正确理解指标 的 indicator_id 不合法: CU1, CU2, CU3, CU4;
                                 误区指标 的 indicator_id 不合法: M1, M2, M3
P_Q_PR_01: invalid_plan — CU1–CU5, MI1–MI3
P_Q_EN_01: invalid_plan — CU1–CU5, MC1–MC4
```

### 原因定位

这是**实验适配层的 Prompt 缺陷**，不是模型能力问题，也不是校验过严：

| 位置 | 是否说明 id 格式 |
|---|---|
| 生产出题 Prompt（`question-generator.ts:379`） | 明确写「小写字母/数字/下划线」 |
| 实验计划 Prompt（`plan-freeze.ts:130-131`） | **只写 `"indicator_id"`，未说明格式** |

生产环境不会遇到这个问题，因为生产出题 Prompt 有约束；实验适配层复制了字段结构却漏掉了这条约束。模型按 `CU1` 这种常见命名习惯作答，被严格校验拒绝。

按任务书「不自动重试、不修改 Prompt、保留真实失败证据」，本轮**未**重跑，也未改 Prompt。

## 3. 调用审计

| call_id | arm | question | case | status | in | out | reasoning | latency_ms |
|---|---|---|---|---:|---:|---:|---:|---:|
| call_00001 | plan | P_Q_PY_01 | — | ok | 342 | 1385 | 656 | 18,287 |
| call_00002 | plan | P_Q_PR_01 | — | ok | 363 | 1524 | 524 | 16,381 |
| call_00003 | plan | P_Q_EN_01 | — | ok | 339 | 1365 | 558 | 17,052 |
| call_00004 | E0 | P_Q_PY_01 | P_PY_01 | ok | 356 | 194 | 7 | 3,720 |
| call_00005 | E1 | P_Q_PY_01 | P_PY_01 | ok | 446 | 318 | 22 | 4,863 |
| call_00006 | E1 | P_Q_PR_01 | P_PR_01 | ok | 454 | 344 | 52 | 4,750 |
| call_00007 | E0 | P_Q_PR_01 | P_PR_01 | ok | 354 | 298 | 15 | 4,416 |
| call_00008 | E0 | P_Q_EN_01 | P_EN_01 | ok | 332 | 253 | 48 | 5,151 |
| call_00009 | E1 | P_Q_EN_01 | P_EN_01 | ok | 430 | 445 | 50 | 7,805 |

- 返回模型全部为 `qwen4-max`，与批准一致。
- 每个响应都有 `x-request-id`、完整 `usage`、`completion_tokens_details.reasoning_tokens`。
- 请求体实测含 `max_completion_tokens: 3000`、`thinking_budget: 1024`，不含 `max_tokens`、`reasoning_effort`。

## 4. Token、延迟与费用

| 项 | 值 |
|---|---:|
| 实际输入 | 3,416 |
| 实际输出（含思考） | 6,126 |
| 其中思考 | 1,932 |
| 实际总 Token | **9,542** |
| 预留 Token | 39,842（批准 59,701） |
| 平均延迟 | 9,158 ms |
| 最大延迟 | 18,287 ms |
| 理论费用（按实际 usage） | **0.21794 CNY** |
| 预留费用 | 0.94022 CNY（批准上限 1.32） |
| 实际账单 | **尚未核实** |

免费额度：实际消耗 9,542，剩余约 990,458。预留 39,842 高于实际消耗，符合保守设计。

## 5. 三组对比

| 样本 | 参考普通 | 参考专项 | E0 普通 | E1 普通 | E1 专项 | E2 普通 | E2 专项 |
|---|---|---|---|---|---|---|---|
| P_PY_01 | correct | correct_understanding | correct (1.0) | correct (1.0) | correct_understanding | — | — |
| P_PR_01 | incorrect | misconception_present | incorrect (0) | incorrect (0) | misconception_present | — | — |
| P_EN_01 | partial | partial_understanding | partial (0.5) | partial (0.5) | **misconception_present** | — | — |

### 观察

- **E0 与 E1 的普通评分完全一致**（3/3），逐条 criterion 判断也一致。
- **E1 专项诊断 2/3 与参考标签一致**：P_PY_01 正确、P_PR_01 正确、P_EN_01 不一致。
- **P_EN_01 的分歧值得注意**：参考答案是 `partial_understanding`，E1 判为 `misconception_present`。学习者说「used to 吧……不过 would 应该也说得通」，E1 认为这体现了「used to 与 would 可互换」的误区。从目标误区定义看，这个判断有依据；参考标签给的是「不确定」，两者差异在于阈值，不是明显错误。**记录为观察，不修改参考标签。**
- **E2 无任何结果**，因为计划全部非法。E2 相对 E1 的价值在本轮**无法评估**。

## 6. 诊断计划语义审核

三个计划虽结构非法，但内容可读，做了纯语义审核（不参考作答与参考标签）：

| 维度 | P_Q_PY_01 | P_Q_PR_01 | P_Q_EN_01 |
|---|---|---|---|
| 目标误区绑定 | 正确（字典赋值不复制） | 正确（条件概率方向） | 正确（used to / would 互换） |
| 忠实于题目与参考答案 | 是 | 是 | 是 |
| 必要条件合理 | CU1+CU2 `all`（输出+机制） | CU1+CU3 `all`（公式+数值） | CU1+CU2+CU3 `all` |
| 支持性指标价值 | CU3/CU4 有诊断价值 | CU2/CU4/CU5 有价值 | CU4/CU5 有价值 |
| 误区特征准确性 | M1/M2/M3 对应目标误区 | MI1/MI2/MI3 对应目标误区 | MC1–MC4 对应目标误区 |
| any/all 组合 | 合理 | 合理 | 合理 |
| 其他知识错误误判 | 未见 | 未见 | 未见 |
| 遗漏明显表现 | 未见 | 未见 | 未见 |
| 不可观察指标 | 未见 | 未见 | 未见 |
| 矛盾或重复 | 未见 | 未见 | 未见 |

分类：**三个均为 `SEMANTIC_PASS`（内容层面）**，但结构层面 `SEMANTIC_FAIL`（id 非法，无法冻结）。

这说明问题纯粹在标识符命名，不在诊断设计质量。若 Prompt 补上 id 格式约束，计划很可能直接可用。

## 7. E2 证据语义审核

无 E2 观察可审，保持 `NOT_EXECUTED`。

## 8. Main 资格

**不具备。**

| 条件 | 结果 |
|---|---|
| 真实接口兼容 | PASS |
| 3 个计划结构合法 | **FAIL**（3/3 非法） |
| 9 个评分任务合法 | PASS（仅 6 个 E0/E1，E2 未执行） |
| E2 确定性推导 | NOT_VERIFIED |
| 计划及证据语义 | 内容 PASS / 结构 FAIL |
| 账本、费用、响应可核验 | PASS |

## 9. 最小修复建议

**一处**：在 `scripts/b2b3/plan-freeze.ts` 的计划 Prompt 中补上 id 格式约束，与生产 `question-generator.ts` 对齐：

```
"indicator_id"：小写字母/数字/下划线
"group_id"：小写字母/数字/下划线
```

不修改校验器（校验是对的），不修改生产 Prompt，不修改模型。

修复后需重新申请 12 次 Pilot 授权（本轮已用 9 次，剩 3 次不足以完成 3 个计划 + 6 个 E2 评分）。

## 10. 状态

```
PILOT_TECHNICAL_NOT_PASS
MAIN_EXECUTION_NOT_READY
EXTERNAL_REAL_MODEL_CALLS_9
PRODUCTION_MECHANISM_UNCHANGED
B3_NOT_STARTED
```

研究结论：

```
INSUFFICIENT_EVIDENCE
```
