# E5.2-B2-B3-Pilot-P3-R1 最终报告

## 1. 本轮做了什么

1. 定位并修复 P3 的 `invalid_plan` 根因：实验计划 Prompt 缺少生产契约里的 `indicator_id` 格式声明。
2. 用未修改的校验器复现历史失败，并证明大写 ID 是唯一的结构缺陷。
3. 重算费用与 Token 预留，申请并执行新一轮 12 次 Pilot。
4. 审核新计划的结构与语义、E2 的证据与推导、三组对照。

## 2. 基线

| 项 | 值 |
|---|---|
| 起始 HEAD | `05d6d7e`（tree `a23bc57`） |
| 执行时 HEAD | `569a88a`（tree `71cded1`） |
| 远程 main | 未修改 |
| 本轮真实调用 | **10**（批准 12） |

## 3. 计划修复

生产契约两处一致：`question-generator.ts:379` 声明格式，`diagnostic-plan.ts:58` 按 `^[a-z0-9][a-z0-9_]*$` 校验。实验 Prompt 只复制了字段名，没有复制格式。

修复只改 `scripts/b2b3/plan-freeze.ts` 的 `buildPlanPrompt`，增加标识符格式、结构上限、生产语义三节。未改校验器、E0/E1 Prompt、生产源码。

**B01 复现**：P3 三份归档回复按原样重放全部失败；仅在内存中小写化 ID 后三份全部通过、0 错误。

## 4. 验证

| 项 | 结果 |
|---|---|
| 实验测试 | 16 文件 / 250 用例通过（R1 新增 17 个） |
| 类型检查 | 退出码 0 |
| 构建 | 成功 |
| 生产目录差异 | 0 行 |
| 预检（执行前） | `ready_for_real_calls: true`，`gate_reasons: []` |

## 5. 真实执行结果

| 项 | 值 |
|---|---|
| 发出 | **10**（计划 3 + E0 2 + E1 2 + E2 3） |
| 未发出 | 2（`P_EN_01` 的 E0 / E1） |
| HTTP | 10/10 200，`finish_reason=stop` |
| 返回模型 | `qwen4-max`（与批准一致） |
| 实际 tokens | 18,007（输入 8,542 / 输出 9,465，含思考 3,877） |
| 预留 tokens | 63,537 / 65,905 |
| 预留费用 | 1.23737 / 1.39 CNY |
| 理论费用 | 0.36937 CNY |
| 实际付费 | 0 元 |
| 平均 / 最大延迟 | 12,047 / 27,086 ms |

**停止原因**：第 11 个任务（`score:P_EN_01:E0:0`）需要 4,277 tokens 预留，剩余 2,368。账本拒绝，请求未发出、未计费。未提高上限、未重试、未切换模型。

根因是费用核验把 E2 输入上界估成「E0 + 3,000 常量」，而真实 E2 含完整计划块，实测是 E0 的 4.3–5.2 倍，三样本合计多出 4,848 tokens。

## 6. 计划与 E2 审核

| 题目 | 结构 | 语义 | E2 推导 |
|---|---|---|---|
| P_Q_PY_01 | `valid`（6 指标 / 3 组） | SEMANTIC_PASS | `correct_understanding` |
| P_Q_PR_01 | `valid`（7 指标 / 4 组） | SEMANTIC_PASS | `misconception_present` |
| P_Q_EN_01 | `valid`（9 指标 / 4 组） | SEMANTIC_PASS | `misconception_present` |

- 观察完整性：3/3 每个指标恰好一条观察，无缺失/多余/重复。
- 引文真实性：全部 `verbatim_quote`，逐条与作答做字符串包含检查，全部通过。
- 服务端推导：3/3 与 `basis` 一致，`path` 可复核。
- P_EN_01 的 E2 判误区与参考 `partial_understanding` 不一致，与 P3 的 E1 结论相同；记录为阈值观察，未调整任何规则。

## 7. 三组对照（完整分母）

| 样本 | 参考 | E0 | E1 普通 / 诊断 | E2 普通 / 诊断 |
|---|---|---|---|---|
| P_PY_01 | correct / correct_understanding | correct | correct / correct_understanding | correct / correct_understanding |
| P_PR_01 | incorrect / misconception_present | incorrect | incorrect / misconception_present | incorrect / misconception_present |
| P_EN_01 | partial / partial_understanding | **not_executed** | **not_executed** | partial / misconception_present |

- 评分槽：7/9 已执行，2 个 `not_executed`。
- `plan_unavailable`：0（三份计划全部合法）。
- 普通评分：已执行 7/7 与参考一致；E2 与 E0 三例完全一致。
- 诊断：已执行 5 个槽位中 4 个与参考一致。

**不能用 3/3 或 100% 报告任何指标。** 正确的分母见 `arm-comparison.md` §4。

## 8. 费用与额度

| 项 | 值 |
|---|---:|
| 本轮实际 tokens | 18,007 |
| 累计实际（含 P3 9,542） | 27,549 |
| 剩余免费额度 | 972,451 |
| 本轮预留 | 63,537 |
| 累计预留（含 P3 39,842） | 103,379 |
| 本地预算 | 900,000 |

本轮远低于预算。但 `pilot-cost-analysis.md` §3 记录的累计问题仍然成立：Pilot + 初步 Main + 历史预留 = 950,016，超出 90 万 50,016。**Main 授权前必须重新核算**，且不得释放历史预留、提高 90 万预算或仅凭平均消耗宣布 Main 可完成。

## 9. 缺陷记录

1. **E2 输入上界估算方法错误**（常量 vs 实际渲染长度）导致预算不足 2 次调用。本轮不修改已绑定的费用核验文件。
2. **`stopped.json` 未生成**：预算耗尽通过 `BudgetExhaustedError` 终止进程，未走 `stops.save()`。任务与账本准确，但停止状态未持久化。本轮不修复（会改动执行期代码、破坏已绑定的源码身份）。

## 10. 状态

```
PROMPT_ALIGNMENT_FIXED
PILOT_TECHNICAL_PASS_ON_PLAN_AND_E2
PILOT_INCOMPLETE_ON_CALL_BUDGET
MAIN_EXECUTION_NOT_READY
INSUFFICIENT_EVIDENCE
PRODUCTION_MECHANISM_UNCHANGED
B3_NOT_STARTED
```

## 11. 研究结论

```
INSUFFICIENT_EVIDENCE
```

P3 的核心失败已修复：计划 3/3 合法，E2 首次真实跑通，确定性推导与引文可核验。但本轮只有 3 个样本、7/9 个评分槽，且 `P_EN_01` 缺 E1，无法支撑 E2 相对 E1 的比较结论。

## 12. 下一步

1. 补齐 `P_EN_01` 的 E0/E1（需要新授权；本轮预算已用尽）。
2. 修正 E2 输入上界估算：按「E0 实际 Prompt + 冻结计划渲染长度」逐样本计算，不再加常量。
3. 修复 `stopped.json` 未持久化的问题。
4. 以上完成后再判断 Main 资格；Main 前必须重新核算累计预算。
