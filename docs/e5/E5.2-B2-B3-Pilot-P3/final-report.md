# E5.2-B2-B3-Pilot-P3 最终报告

## 1. 基线

| 项 | 值 |
|---|---|
| 起始 HEAD | `dc6beb35b89d5014f6cc265394b58061a70b5ccc`（tree `649c70b…`） |
| 远程 main | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb`（未修改） |
| 本轮源码 | 见 `assets/git/delivery.txt` |
| 真实模型调用 | 0 |

## 2. 本轮完成

1. 核实 qwen4-max 的官方参数：`max_completion_tokens` 含思维链，`thinking_budget` 默认 131072 且与 `reasoning_effort` 互斥。
2. 配置支持显式 `thinking_budget = 1024`，并校验其小于输出上限、拒绝 `reasoning_effort`。
3. 免费额度以 Token 计：账本新增累计 Token 上限，与费用上限并列。
4. 403 `AllocationQuota.FreeTierOnly` 停止，不切换模型。
5. 重算费用：Pilot 59,701 tokens / 1.32 CNY；Main 819,453 tokens / 17.59 CNY；合计 879,154，低于 90 万预算。
6. 生成 P3 授权申请与预检。

## 3. 测试

| 项 | 结果 |
|---|---|
| 实验测试 | 15 文件 / 233 用例通过 |
| 类型检查 | 退出码 0 |
| 构建 | 成功 |
| 生产目录差异 | 0 行 |
| 真实模型调用 | 0 |

## 4. 授权与执行

用户于 2026-12-14 批准 qwen4-max / 12 次 / 59,701 tokens / 1.32 CNY / 仅 Pilot。授权文件复制到仓库外并只改 commit/tree 绑定到实际执行 checkout（`54d28f0` / `9ca8ea`），authorization_id 与全部预算字段未变。

最终预检 `ready_for_real_calls: true`，`gate_reasons: []`。

## 5. 真实执行结果

| 项 | 值 |
|---|---|
| 实际调用 | **9**（计划 3 + E0 3 + E1 3） |
| 未发出 | 3（E2，计划非法） |
| 状态 | 9/9 `ok`，`finish_reason=stop` |
| 实际 tokens | 9,542（输入 3,416 / 输出 6,126，含思考 1,932） |
| 预留 tokens | 39,842（上限 59,701） |
| 理论费用 | 0.21794 CNY（上限 1.32） |
| 实际账单 | 尚未核实 |
| 平均 / 最大延迟 | 9,158 ms / 18,287 ms |

**关键失败**：三个诊断计划全部 `invalid_plan`，模型使用大写 `indicator_id`（CU1、M1、MI1、MC1），不符合 `^[a-z0-9][a-z0-9_]*$`。三个计划的内容语义审核均为 `SEMANTIC_PASS`，失败纯粹来自命名格式。

根因：实验计划 Prompt（`plan-freeze.ts:130-131`）未说明 id 格式，生产出题 Prompt（`question-generator.ts:379`）有该约束。

## 6. 三组对比

| 样本 | 参考 | E0 普通 | E1 普通 | E1 专项 | E2 |
|---|---|---|---|---|---|
| P_PY_01 | correct / correct_understanding | correct | correct | correct_understanding | — |
| P_PR_01 | incorrect / misconception_present | incorrect | incorrect | misconception_present | — |
| P_EN_01 | partial / partial_understanding | partial | partial | misconception_present | — |

E0 与 E1 普通评分 3/3 一致。E1 专项 2/3 与参考一致；P_EN_01 判为误区，与参考的「部分理解」存在阈值差异，记录为观察，未修改参考标签。E2 无结果。

## 7. 状态

```
PILOT_TECHNICAL_NOT_PASS
MAIN_EXECUTION_NOT_READY
EXTERNAL_REAL_MODEL_CALLS_9
PRODUCTION_MECHANISM_UNCHANGED
B3_NOT_STARTED
```

适用**情况 B**。

## 8. 研究结论

```
INSUFFICIENT_EVIDENCE
```

E2 未产生任何结果，无法评估其相对 E1 的价值。

## 9. 下一步

1. 在实验计划 Prompt 补上 id 格式约束（与生产对齐）。
2. 重新申请 Pilot 授权（本轮剩 3 次，不足以完成 3 计划 + 6 E2 评分）。
3. 修复后重跑，再判断 Main 资格。
