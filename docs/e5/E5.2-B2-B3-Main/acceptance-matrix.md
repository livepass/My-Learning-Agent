# Main 执行资格收尾 — 验收矩阵

| 编号 | 验收内容 | 结论 | 证据 |
|---|---|---|---|
| H01 | P3 / P3-R1 原始结果保留 | PASS | 两个目录未修改 |
| H02 | P3-R1 不登记为完整 Pilot PASS | PASS | `history-audit.md` §1 |
| H03 | 统计口径修正为完整分母 | PASS | `history-audit.md` §2 |
| H04 | 不拼接两个 Pilot | PASS | `history-audit.md` §3 |
| H05 | 授权时间核查 | PASS | `history-audit.md` §4 |
| H06 | 独立更正记录，不伪造批准时间 | PASS | `history-audit.md` §4.3 |
| H07 | 理论费用 / 免费额度抵扣 / 已核实账单三分 | PASS | `history-audit.md` §5 |
| P01 | 删除 `PLAN_ALLOWANCE` 常量 | PASS | `e52-b2b3-p3r1-cost.mts`；`grep` 无残留 |
| P02 | 估算与发送共用 Prompt 构建函数 | PASS | `budget-estimate.ts`；`runner.ts` 的 `armPrompt` |
| P03 | 覆盖计划 / E0 / E1 / E2 / 完整计划渲染 | PASS | `estimateCallBounds` |
| P04 | 合法提示上下文 | PASS | `armPrompt` 内部 `withHint` |
| P05 | 消息封装开销 | PASS | `inputTokenUpperBound` |
| P06 | 完整输出预算 | PASS | `max_completion_tokens + tolerance` |
| P07 | 用 P3-R1 冻结计划离线验证 | PASS | 10/10 与账本一致；G01 |
| P08 | 区分 `before_plan` 与 `after_plan` | PASS | `budget-estimate.ts` 类型；G01 |
| P09 | 不把 Pilot 平均长度当正式上界 | PASS | `main-budget.md` §3；G01 断言 Main 输入 > 400k |
| Q01 | 计算现有机制能否支持 Main | PASS | 1,876,692 > 796,621，不能 |
| Q02 | 提出待批准结算方案 | PASS | `settlement-proposal.md` |
| Q03 | 历史预留不变 | PASS | 103,379 计入累计 |
| Q04 | 未批准前不实现结算 | PASS（当时） | 提案阶段无 `ledger.ts` 改动 |
| Q05 | 批准后实现结算 | PASS | `settlement-implementation.md`；`settlement.test.ts` 11 用例 |
| Q06 | 原始账本只追加 | PASS | T01：账本行预留未变 |
| Q07 | 失败/未知保留全额预留 | PASS | T03：失败与截断均无结算行 |
| Q08 | 费用不参与结算 | PASS | T04 |
| Q09 | 结算可让长跑装进上限 | PASS | T05：40k 上限下 12 次完成；关闭则中途停止 |
| S01 | 停止状态持久化 | PASS | F04 |
| S02 | 超限请求不发出 | PASS | F04：`provider.requests.length === 0` |
| S03 | 区分未发出与结果未知 | PASS | 新增 `not_issued` |
| S04 | 不自动重试未知结果 | PASS | `outcome_unknown` 仍不可重试 |
| S05 | 重启不绕过停止门禁 | PASS | `previousStop` 检查在首请求前 |
| A01 | 授权时间格式校验 | PASS | G02 |
| A02 | 拒绝晚于执行的批准 | PASS | G02 |
| A03 | 不改变历史授权记录 | PASS | P3 / P3-R1 授权文件未改 |
| A04 | 不降低 commit/tree/manifest 校验 | PASS | `authorization.ts` 仅新增时间检查 |
| M01 | 六类分母可区分 | PASS | G03；`metrics.ts` 类型 |
| M02 | 所有预期样本进入分母 | PASS | G03 单元用例：support 3、FN 3 |
| M03 | 仅对已证实问题做最小修改 | PASS | 三处改动，无重构 |
| R01 | 模型参数与 Pilot 一致 | PASS | `main-execution-config.json` |
| R02 | gold-v1 与标注哈希不变 | PASS | `f1852afe…` / `b23f3d8e…` |
| R03 | 156 次构成 | PASS | 12 + 48×3 |
| R04 | 计划失败不自动重生成 | PASS | `main-protocol.md` §4.1 |
| R05 | 评分前预算硬门禁 | PASS | `checkScoringBudget` 接入 `bindPlans()` 之后；`main-protocol.md` §4.2 |
| G-M01 | 费用核验文件与读取契约一致 | PASS | 顶层字段；`cost-verification.ts` 单一读取器；M01 三用例 |
| G-M02 | 冻结计划后预算不足则评分 0 次 | PASS | 端到端：3 条计划请求、0 条评分、`scoring-budget.json` + `stopped.json` |
| G-M02b | 只统计待发出评分调用 | PASS | 计数规则；E2 无计划、已提交、已发出、失败均排除 |
| G-M03 | 正式 Main 预检验证 48 条人工标注 | PASS | `preflight-main.json`：48/48，0 条 Pilot 参考标签 |
| G-M04 | 异常结算记录不降低占用 | PASS | 六类异常；历史 63,537 占用 = 预留 |
| G-M05 | 登记实际 commit / tree / manifest | PASS | `preflight-post-commit.json`：`25c5e77` / `38934f8` / `aab4807e`，工作树干净 |
| G-M06 | 阶段 2 门禁可行性核验 | **FAIL（预期内）** | 代理计划下评分预留 873,187 > 可用约 661,055；选项见 `main-authorization-request.md` §6.1 |
| L01 | 本轮真实调用 0 次 | PASS | 无请求发出 |
| L02 | 不提前生成正式计划 | PASS | 计划目录为空 |
| L03 | 不修改生产机制 | PASS | `production-diff.txt` 为空 |
| L04 | 不修改 main 分支 | PASS | 仅在特性分支提交 |
| L05 | 不开展 B3 | PASS | — |

## 状态

```
MAIN_EXECUTION_NOT_READY
FINAL_GATE_FIXES_M01_M04_APPLIED
QUOTA_SETTLEMENT_APPROVED_AND_IMPLEMENTED
AWAITING_MAIN_AUTHORIZATION
EXTERNAL_REAL_MODEL_CALLS_0
```

阻塞项：

1. **Main 授权未批准**（B-02）。
2. **阶段 2 门禁按现协议无法通过**（G-M06）：代理计划下评分预留 873,187，可用约 661,055。需要在「照协议执行并预期停止 / 改逐请求门禁 / 提高预算」中由用户选择（`main-authorization-request.md` §6.1）。

已解决：额度结算策略（B-01，2026-12-14）；M01–M04 门禁修正（`final-gate-fixes.md`，commit `25c5e77`）。
