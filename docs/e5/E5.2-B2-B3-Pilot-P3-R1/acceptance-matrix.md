# P3-R1 验收矩阵

> 本轮的范围是「修复计划 Prompt 并准备新一轮授权」。真实调用尚未批准，因此 E01–E06 中的执行类结论保持未验证。

| 编号 | 验收内容 | 结论 | 证据 |
|---|---|---|---|
| A01 | 计划 Prompt 与生产契约对照 | PASS | `prompt-alignment.md` §2 |
| A02 | ID 格式与校验器规则一致 | PASS | `prompt-alignment.md` §3；F01/F02/F03 |
| A03 | 语义约束来自生产，不新增实验专用规则 | PASS | `prompt-alignment.md` §4；F04 |
| A04 | 改动范围仅实验适配层 + 测试/成本/文档 | PASS | `prompt-alignment.md` §5；`assets/test-logs/production-diff.txt` 为空 |
| B01 | 历史失败可复现，且仅因 ID 大写 | PASS | `historical-failure-reproduction.md`；`assets/audit/p3r1-replay.json` |
| B02 | F01–F09 回归 | PASS | 17/17；`assets/test-logs/experiment-tests.txt` |
| C01 | 配置冻结 | PASS | `0ff23c9f…`，模型与推理参数未变 |
| C02 | 费用与 Token 重算 | PASS | 65,905 tokens / 1.39 CNY；`pilot-cost-analysis.md` |
| C03 | 历史预留保留 | PASS | 39,842 计入累计，未释放 |
| C04 | 累计预算核对 | **超出** | 950,016 > 900,000，超出 50,016；已在 `pilot-cost-analysis.md` §3 如实记录 |
| C05 | 新 run_id 与新目录 | PASS | `pilot-real-r1`，独立 runs / ledger 目录 |
| C06 | 新授权申请 | PASS（待批准） | `pilot-authorization-request.md`；授权文件为 `pending` |
| D01 | 预检 `ready_for_real_calls: true` | 未达成 | 提交前预检，外部条件未满足；见 `pilot-execution-readiness.md` |
| D02 | 真实调用 12 次 | NOT_EXECUTED | 等待用户批准 |
| E01 | 计划结构审核 | NOT_EXECUTED | 无新计划 |
| E02 | 计划语义审核（不看作答与标签） | NOT_EXECUTED | 无新计划 |
| E03 | E2 证据审核 | NOT_EXECUTED | 无 E2 |
| E04 | 三组对照表 | NOT_EXECUTED | 无数据 |
| E05 | 完整分母（区分 `plan_unavailable` 与 `not_executed`） | NOT_EXECUTED | 无数据 |
| E06 | 费用与额度实测 | NOT_EXECUTED | 无调用 |
| F01 | 生产机制未改动 | PASS | 生产目录 0 行改动 |
| F02 | 冻结资产未改动 | PASS | 数据集/标注/phase-zero 哈希与 P1 一致 |
| F03 | Main 未开始 | PASS | — |
| F04 | B3 未开始 | PASS | — |

## 状态

```
PROMPT_ALIGNMENT_FIXED
PILOT_TECHNICAL_NOT_PASS      (上一轮结论未改变)
MAIN_EXECUTION_NOT_READY
INSUFFICIENT_EVIDENCE
EXTERNAL_REAL_MODEL_CALLS_0   (本轮)
```

`PILOT_TECHNICAL_NOT_PASS` 不能因为「Prompt 已修好」而撤销：只有在新的 12 次真实调用里拿到 3 份合法计划并跑通 E2，才能重判。
