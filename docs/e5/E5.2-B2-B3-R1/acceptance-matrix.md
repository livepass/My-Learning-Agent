# 验收矩阵 G01–G30 / X01–X05

状态只允许 `PASS` / `FAIL` / `NOT_VERIFIED` / `BLOCKED`。外部授权未满足的项一律不标
PASS。实验准备完成不等于外部授权已满足。

## 1. 内部门禁 G01–G30

| 门禁 | 验收要求 | 结论 | 证据 |
|---|---|---|---|
| G01 | Git 基准及生产零改动 | PASS | `baseline-audit.md`；`assets/git/baseline.txt`；`assets/test-logs/production-diff.txt`（0 行） |
| G02 | 正式执行授权强制校验 | PASS | `execution-authorization.md`；`authorization.test.ts` A01–A13；未批准请求被拒（8 项全失败） |
| G03 | 人工标注与数据集绑定 | PASS（机制） | `authorization.ts` 检查逐条 `annotation_status`、`final_label` 与两个哈希；真实标注仍 `HUMAN_ANNOTATION_PENDING` |
| G04 | 配置、源码及模型身份绑定 | PASS（机制） | `EXPERIMENT_CONFIG_FROZEN` / `EXPERIMENT_SOURCE_FROZEN` / provider+model 匹配；A05–A07 |
| G05 | 阶段与预算授权 | PASS（机制） | `STAGE_AUTHORIZED` + `approved_max_calls`；A08、A09 |
| G06 | 实际调用次数硬性限制 | PASS | `ledger.ts` `reserve()` 在请求前落盘；预算 2 的第 3 次调用抛错 |
| G07 | 连续故障停止 | PASS | `FailureStreak(5)`；`ledger.test.ts` 两个用例 |
| G08 | 调用账本持久化 | PASS | `assets/call-ledger/smoke-fixture-c2/ledger.jsonl`，312 行 / 156 唯一调用；重启不重置 |
| G09 | 唯一题目一次正式计划生成 | PASS | `assets/plan-freeze/smoke-fixture-c2/plans.jsonl`，12 题 12 条，全部 `valid` |
| G10 | 失败计划不静默重复生成 | PASS | `plan-freeze.test.ts` P02/P03；`reproduce` F03 第二次 save 返回 false |
| G11 | 计划输入无测试标签泄漏 | PASS | `plan-freeze.test.ts` P11 与哨兵用例；白名单 4 字段 |
| G12 | 冻结计划持久化与复用 | PASS | `PlanStore` 跨进程复用（P04）；`run.json` 记录 12 个计划哈希 |
| G13 | 中断恢复不重复调用 | PASS | `assets/recovery/smoke-fixture-c2/resume.txt`：第二次运行 0 次新调用 |
| G14 | 原始结果防覆盖 | PASS | `run-state.ts` 只写一次；F04 第二次写入返回 false |
| G15 | E0/E1/E2 普通评分公平 | PASS | 三组共用 `validateOrdinary`；`arms.test.ts` 4–7 |
| G16 | E1 直接诊断基准保持 | PASS | `baseline-fairness.md`；E1 拿到目标描述 + 四类定义 + 历史措辞 |
| G17 | 全样本 Accuracy 正确 | PASS | `metrics.ts` 分母为数据集样本数；T03 期望 0.5，实测 0.5 |
| G18 | 全样本 Macro-F1 正确 | PASS | T03 期望 0.666667，实测 0.6666666666666666 |
| G19 | support 与无效输出统计正确 | PASS | support 含无效；4×5 混淆矩阵；T04/T07/T08/T10 |
| G20 | A/B/C/D 风险指标正确 | PASS（机制） | `computeRisks`；T12；fixture 分子全 0，分母 A32/B15/C7/D12 |
| G21 | 原始引文来源统计完整 | PASS | `quotes.ts` 从原始回复提取；F06 手算 0.5；fixture 全量 48/48、82/82 |
| G22 | 引文资格与语义审核分离 | PASS（机制） | 四层分离；`qualification_rate` 与 `source_rate` 独立；语义审核待人工 |
| G23 | 48 条候选样本完整审校 | PASS | `dataset-review.md` 逐条表；candidate-2 0 error / 0 warning |
| G24 | 挑战性样本覆盖改善 | PASS | 覆盖表：7/4/4/4/5/3/3/12，全部达到或超过目标 |
| G25 | 人工独立审核材料可用 | PASS（材料） | 48 条盲审表 + 对照表 + 记录模板 + 规范；记录文件为空，未伪造 |
| G26 | 两个目标误区语义隔离 | PASS（链路） | `semantic-target-isolation.md`；真实 HTTP 10/10；`identity_isolated`、`semantic_isolated` 均为 true |
| G27 | B3 画像及证据隔离 | PASS | 生产零改动（`evidence-adapter.ts`、`state-engine.ts` 相对 `0c65bc7` 无 diff）；`evidence-adapter.test.ts` + `state-engine.test.ts` 21 例通过（`assets/test-logs/b3-isolation.txt`）；本轮未推进任何误区状态 |
| G28 | 独立预运行脚本可用 | PASS | `pilot-protocol.md`；`assets/pilot-fixture/` 12 次调用全部 ok |
| G29 | 实验脚本专项测试通过 | PASS | 9 文件 / 101 用例（`assets/test-logs/b2b3-tests.txt`） |
| G30 | 真实模型调用零越权 | PASS | `REAL_MODEL_CALLS_ZERO`；未批准请求全部被门禁拒绝 |

## 2. 外部授权门禁 X01–X05

| 编号 | 外部条件 | 结论 | 当前事实 |
|---|---|---|---|
| X01 | 真实人工标注确认 | BLOCKED | 48 条 `annotation_status: pending`，`annotation-records.jsonl` 为空 |
| X02 | 正式数据集冻结 | BLOCKED | 依赖 X01；数据集哈希已计算但未写入授权 |
| X03 | 真实 Provider 和 Model 确认 | BLOCKED | 配置仍为 `REPLACE_WITH_*` 占位符 |
| X04 | 真实模型预运行预算批准 | BLOCKED | `approved_max_calls` 为 null |
| X05 | 主实验预算批准 | BLOCKED | 同上 |

## 3. 汇总

| 结论 | 数量 |
|---|---:|
| PASS | 30 |
| FAIL | 0 |
| NOT_VERIFIED | 0 |
| BLOCKED | 5（X01–X05） |

G03/G04/G05/G20/G22 标为“机制”：门禁与算法已验证，真实数值需要真实运行；这不是把
未执行写成通过——对应外部条件在 X01–X05 中明确为 BLOCKED。

## 4. 研究结论

```
INSUFFICIENT_EVIDENCE
```

真实模型实验未执行，不能判定 E2 相对 E0/E1 的优劣。工程、数据与协议已就绪。

## 5. 授权状态

```
EXECUTION_AUTHORIZATION_GATE_PASS
HUMAN_ANNOTATION_PENDING
PROVIDER_CONFIGURATION_PENDING
PILOT_EXECUTION_APPROVAL_PENDING
MAIN_EXECUTION_APPROVAL_PENDING
REAL_MODEL_CALLS_ZERO
```
