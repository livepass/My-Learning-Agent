# P3-R1 验收矩阵

| 编号 | 验收内容 | 结论 | 证据 |
|---|---|---|---|
| A01 | 计划 Prompt 与生产契约对照 | PASS | `prompt-alignment.md` §2 |
| A02 | ID 格式与校验器规则一致 | PASS | `prompt-alignment.md` §3；F01/F02/F03 |
| A03 | 语义约束来自生产，不新增实验专用规则 | PASS | `prompt-alignment.md` §4；F04 |
| A04 | 改动范围仅实验适配层 + 测试/成本/文档 | PASS | `assets/test-logs/production-diff.txt` 为空 |
| B01 | 历史失败可复现，且仅因 ID 大写 | PASS | `historical-failure-reproduction.md`；`assets/audit/p3r1-replay.json` |
| B02 | F01–F09 回归 | PASS | 17/17；`assets/test-logs/experiment-tests.txt` |
| C01 | 配置冻结 | PASS | `0ff23c9f…`，模型与推理参数未变 |
| C02 | 费用与 Token 重算 | PASS | 65,905 tokens / 1.39 CNY |
| C03 | 历史预留保留 | PASS | 39,842 计入累计，未释放 |
| C04 | 累计预算核对 | **超出** | 950,016 > 900,000，超出 50,016；`pilot-cost-analysis.md` §3 |
| C05 | 新 run_id 与新目录 | PASS | `pilot-real-r1`，独立 runs / ledger |
| C06 | 新授权 | PASS | `E52-B2B3-PILOT-P3-R1-2026-12-14`，仅 pilot |
| D01 | 预检 `ready_for_real_calls: true` | PASS | `gate_reasons: []`；`assets/preflight/preflight-final.json` |
| D02 | 真实调用 | **PARTIAL** | 10/12；第 11 次被 Token 上限拒绝 |
| D03 | 调用 / Token / 费用不超限 | PASS | 10/12、63,537/65,905、1.23737/1.39 |
| D04 | 实际付费 0 元 | PASS（按理论） | 免费额度覆盖；账单未核实 |
| D05 | 无重试、无换模型、无提额 | PASS | 账本 10 个 call_id，无重试记录 |
| D06 | 停止时落盘 | **PARTIAL** | 任务与账本准确；`stopped.json` 未生成 |
| E01 | 计划结构审核 | PASS | 3/3 `valid`；`plan-review.md` §1 |
| E02 | 计划语义审核（不看作答与标签） | PASS | 3/3 SEMANTIC_PASS；`plan-review.md` |
| E03 | E2 证据与推导审核 | PASS | 观察完整、引文逐字、推导一致；`evidence-review.md` |
| E04 | 三组对照表 | PASS | `arm-comparison.md` §1 |
| E05 | 完整分母（区分 `plan_unavailable` / `not_executed`） | PASS | 7/9 槽位；`plan_unavailable` 0，`not_executed` 2 |
| E06 | 费用与额度实测 | PASS | `pilot-cost-analysis.md` §6 |
| F01 | 生产机制未改动 | PASS | 生产目录 0 行 |
| F02 | 冻结资产未改动 | PASS | 数据/标注/phase-zero 哈希未变 |
| F03 | Main 未开始 | PASS | — |
| F04 | B3 未开始 | PASS | — |

## 状态

```
PROMPT_ALIGNMENT_FIXED
PILOT_TECHNICAL_PASS_ON_PLAN_AND_E2
PILOT_INCOMPLETE_ON_CALL_BUDGET
MAIN_EXECUTION_NOT_READY
INSUFFICIENT_EVIDENCE
EXTERNAL_REAL_MODEL_CALLS_10
```

P3 的 `PILOT_TECHNICAL_NOT_PASS` 已由本轮解除：计划 3/3 合法、E2 3/3 执行、推导可核验。但 Pilot 未跑满 12 次，评分槽 7/9，因此不构成「Pilot 完整通过」。
