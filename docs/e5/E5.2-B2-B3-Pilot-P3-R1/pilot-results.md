# P3-R1 真实 Pilot 执行结果

## 1. 授权与执行身份

| 项 | 值 |
|---|---|
| 授权 | `E52-B2B3-PILOT-P3-R1-2026-12-14`，`approved`，仅 `pilot` |
| run_id | `pilot-real-r1` |
| 源码 | `569a88a` / tree `71cded1` / 清单 `fa0d5299…`（40 文件） |
| 配置 | `0ff23c9f…` |
| 费用核验 | `c14c70db…` |
| 预检 | `ready_for_real_calls: true`，`gate_reasons: []`（`assets/preflight/preflight-final.json`） |
| 授权文件位置 | 仓库外 `$HOME/b2b3-p3r1-exec/pilot-authorization.json` |
| 凭证 | 进程内复用 `DASHSCOPE_API_KEY`，未打印、未提交 |

## 2. 执行结果

**10 次调用发出，10/10 HTTP 200，`finish_reason=stop`，返回模型 `qwen4-max`。**

第 11 次调用被账本拒绝：

```
free-quota token budget exhausted: reserved 63537 + next 4277 > approved 65905
```

| 项 | 值 |
|---|---:|
| 批准调用 | 12 |
| 实际发出 | **10** |
| 计划生成 | 3 |
| E0 | 2 |
| E1 | 2 |
| E2 | 3 |
| 未发出 | 2（`P_EN_01` 的 E0 与 E1） |

未发出的原因不是 Provider 故障，而是**批准的 Token 上限不足**。第 11 个任务（`score:P_EN_01:E0:0`）需要 4,277 tokens 预留（输入 1,267 + 输出 3,010），当时只剩 2,368。账本在发送前拒绝，**该请求从未发出、未产生费用**。

`P_EN_01` 的臂顺序是 `E2 → E0 → E1`（`armOrder` 轮换），所以 E2 已完成，E0/E1 被预算挡住。这是执行顺序造成的，不是 E2 被特殊处理。

### 为什么预算不够（如实说明）

费用核验里的 E2 输入上界用的是「E0 上界 + 3,000 常量」，而真实 E2 Prompt 含完整计划块，实际是 E0 的 4–5 倍：

| 样本 | E0 预留输入 | E2 实际预留输入 |
|---|---:|---:|
| P_PY_01 | 1,249 | 5,405 |
| P_PR_01 | 1,149 | 5,953 |
| P_EN_01 | 1,267 | 6,155 |

三份计划合计 6,514 tokens 输入（P3 时三份非法计划无法进 E2，这部分上界从未被消耗）。E2 实际比估算多用了约 4,700 tokens，把最后两个 E0/E1 挤掉了。**本轮没有提高上限，没有释放预留，没有重试。**

## 3. 实际消耗

| 项 | 值 |
|---|---:|
| 输入 tokens | 8,542 |
| 输出 tokens（含思考） | 9,465 |
| 其中思考 tokens | 3,877 |
| 实际总 tokens | **18,007** |
| 预留 tokens | 63,537（上限 65,905） |
| 理论费用（按实际 usage） | **0.36937 CNY** |
| 预留费用 | 1.23737 CNY（上限 1.39） |
| 实际账单 | **尚未核实** |
| 平均 / 最大延迟 | 12,047 ms / 27,086 ms |

免费额度：本轮实际 18,007，累计实际（含 P3 的 9,542）27,549，剩余 972,451。

## 4. 停止时的落盘状态

| 项 | 状态 |
|---|---|
| 计划 | 3/3 `valid`，已冻结 |
| 任务记录 | 10 个 `result_committed`；`score_P_EN_01_E0_0` 停在 `reserved`（`call_id: null`，无账本记录） |
| 账本 | 20 条（10 `started` + 10 `ok`），10 个 `call_id` |
| 原始响应 | 10 份 `.response.json` + 10 份 `.txt`，含请求体、响应体、双哈希、request_id、完整 usage |
| `stopped.json` | **未生成** |

`stopped.json` 缺失是一个需要记录的缺陷：预算耗尽由 `BudgetExhaustedError` 抛出并终止进程，没有走 `stops.save()` 路径，所以「本次运行已停止」没有被持久化。任务记录与账本本身是准确的（未发出的请求没有被记账），但下一次 resume 不会先看到停止标记。本轮不修复、不 resume——修复会改动执行期代码并破坏已绑定的源码身份。

## 5. 结论

| 项 | 结果 |
|---|---|
| 计划结构 | **3/3 通过**（上一轮 0/3） |
| E2 执行 | **3/3 完成**，服务端推导出结论 |
| 调用预算 | 10/12，未超限 |
| Token 预算 | 63,537/65,905，未超限 |
| 费用预算 | 1.23737/1.39，未超限 |
| 实际付费 | 0 元（免费额度覆盖） |
| 三臂完整性 | **7/9 个评分槽**，`P_EN_01` 的 E0/E1 为 `not_executed` |

**P3 的失败（计划全部非法）已确认修复**：新 Prompt 下三份计划全部合法，E2 首次真实跑通。

但本轮**没有**跑满 12 次，也没有得到完整的 3×3 对照。因此：

```
PILOT_TECHNICAL_PASS_ON_PLAN_AND_E2
PILOT_INCOMPLETE_ON_CALL_BUDGET
MAIN_EXECUTION_NOT_READY
INSUFFICIENT_EVIDENCE
```

`INSUFFICIENT_EVIDENCE` 不变：3 个样本、7 个评分槽，无法支撑 E2 相对 E1 的比较结论。
