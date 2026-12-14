# E5.2-B2-B3-Pilot-P3-R1 最终报告

## 1. 本轮范围

P3 的真实 Pilot 已消耗 9 次调用并以 3/3 `invalid_plan` 停止。本轮**不重试、不扩大实验**，只做一件事：把实验适配层的计划 Prompt 对齐到生产契约，然后为新一轮 12 次 Pilot 重新申请授权。

本轮真实模型调用 **0 次**。

## 2. 基线

| 项 | 值 |
|---|---|
| 起始 HEAD | `05d6d7e`（tree `a23bc57`） |
| 远程 main | 未修改 |
| 真实调用 | 0 |
| 冻结资产 | gold-v1 / 人工标注 / Pilot 数据 / Pilot 标注 / phase-zero 哈希与 P1 一致 |

## 3. 根因确认

P3 的失败层次是**实验适配层 Prompt 与生产契约不一致**，不是模型能力、解析器或校验器：

| 位置 | 是否声明 `indicator_id` 格式 |
|---|---|
| 生产出题 Prompt `question-generator.ts:379` | 是（小写字母/数字/下划线） |
| 生产校验器 `diagnostic-plan.ts:58` | 是（`^[a-z0-9][a-z0-9_]*$`） |
| 实验计划 Prompt（P3 版本） | **否** |

证据：把 P3 归档的三份计划在**内存中**小写化 ID 后，用**未修改**的校验器重放，三份全部通过、0 错误（`assets/audit/p3r1-replay.json`）。说明大写 ID 是唯一的结构缺陷。

## 4. 本轮改动

| 文件 | 改动 |
|---|---|
| `scripts/b2b3/plan-freeze.ts` | 新增 `INDICATOR_ID_RULE`；`buildPlanPrompt` 增加标识符格式、结构规则、生产语义规则三节 |
| `scripts/b2b3/__tests__/p3r1.test.ts` | 新增 17 个用例（F01–F09 + B01） |
| `scripts/e52-b2b3-p3r1-cost.mts` | 本轮费用重算，含历史预留 |
| `scripts/b2b3/source-manifest.ts` / `tsconfig.json` | 登记新脚本（清单 40 文件） |
| `docs/e5/E5.2-B2-B3-Pilot-P3-R1/**` | 本轮交付文档与资产 |

未改动：生产源码、E0/E1 Prompt、`validateDiagnosticPlan`、`evaluateDiagnosis`、gold-v1、人工标注、P3 冻结计划与原始响应、模型与推理参数。

## 5. 验证

| 项 | 结果 |
|---|---|
| 实验测试 | 16 文件 / 250 用例通过（其中 R1 新增 17 个） |
| 类型检查 | 退出码 0 |
| 构建 | 成功 |
| 生产目录差异 | 0 行 |
| 真实调用 | 0 |

日志：`assets/test-logs/`。

## 6. 费用与额度重算

| 项 | P3 | P3-R1 |
|---|---:|---:|
| 调用 | 12 | 12 |
| 输入上界 | 23,581 | 29,785 |
| 输出上界 | 36,120 | 36,120 |
| Token 预留 | 59,701 | **65,905** |
| 理论费用上限 | 1.32 CNY | **1.39 CNY** |
| 实际允许付费 | 0 元 | 0 元 |

输入上界上升 6,204，全部来自计划 Prompt 新增的固定文本（每题 +2,068 字节）。输出上界不变。

### 累计预算（本轮发现，需在 Main 前处理）

| 项 | tokens |
|---|---:|
| 本轮 Pilot | 65,905 |
| 历史 P3 预留（不释放） | 39,842 |
| Pilot + 历史 | 105,747 ✅ |
| + 初步 Main 预留 | 844,269 |
| **总计** | **950,016** ❌ 超出 90 万 50,016 |

本轮 Pilot 本身可以执行。但正式 Main 前必须重新核算累计，且不得通过释放历史预留、提高 90 万预算或仅凭平均消耗宣布 Main 可完成。

## 7. 授权状态

新授权申请已写入 `pilot-authorization-request.md`，授权文件 `pilot-authorization.pending.json` 保持 `pending`：

| 项 | 申请值 |
|---|---|
| run_id | `pilot-real-r1` |
| 调用 | 12 |
| Token 预留 | 65,905 |
| 费用上限 | 1.39 CNY |
| 实际允许付费 | 0 元 |
| 范围 | 仅 pilot |

P3 的授权已执行并耗尽，未使用的 3 次调用不构成本轮授权。

## 8. 预检

提交前预检 `ready_for_real_calls: false`，`gate_reasons` 全部来自「授权未填写 + 工作树未提交 + 该 shell 无凭证」，属预期。完整 `gate_reasons` 见 `pilot-execution-readiness.md` §1。

按 P3 修正方案，提交后先在仓库外绑定实际 commit/tree，再跑最终预检，避免授权身份循环。

## 9. 状态

```
PROMPT_ALIGNMENT_FIXED
PILOT_TECHNICAL_NOT_PASS        (上一轮结论保持)
MAIN_EXECUTION_NOT_READY
INSUFFICIENT_EVIDENCE
EXTERNAL_REAL_MODEL_CALLS_0     (本轮)
PRODUCTION_MECHANISM_UNCHANGED
B3_NOT_STARTED
```

## 10. 研究结论

```
INSUFFICIENT_EVIDENCE
```

P3 的 E2 未产生任何结果，本轮也没有新增真实调用。E2 相对 E1 的价值仍无证据。

## 11. 下一步

1. 用户批准本轮 12 次 Pilot（`run_id: pilot-real-r1`）。
2. 批准后在仓库外绑定授权、跑最终预检至 `ready_for_real_calls: true`、`gate_reasons: []`。
3. 执行 12 次调用，冻结 HEAD。
4. 按 E01–E06 审核计划结构、语义、E2 证据与三组对照，给出完整分母。
5. 只有新 Pilot 跑通，才重新判断 Main 资格；Main 前必须重新核算累计预算。
