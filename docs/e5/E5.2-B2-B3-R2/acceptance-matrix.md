# 验收矩阵 G01–G10

状态只允许 `PASS` / `FAIL` / `NOT_VERIFIED` / `BLOCKED`。外部授权未满足的项不标 PASS。

## 1. 内部门禁

| 门禁 | 验收内容 | 结论 | 证据 |
|---|---|---|---|
| G01 | 授权、固定账本及并发预算保护通过 | PASS | `execution-integration-fixes.md` 第 2 节；I06、I10、I11、`runner.test.ts` S01-03b；`assets/concurrent-execution/` |
| G02 | 实际请求中断恢复通过 | PASS | `budget-and-recovery-validation.md`；I07、I08、I09；`assets/interruption-recovery/` |
| G03 | 诊断计划及原始结果不可静默覆盖 | PASS | `PlanStore.save` 不覆盖；`writeResult` 不覆盖；`bindPlans` 对已变计划抛错；`plan-freeze.test.ts` P02/P07/P10 |
| G04 | 实际源码、配置、数据及人工记录绑定通过 | PASS（机制） | 源码清单 27 文件（无重复项）；`run.json` 绑定 `source_manifest_sha256` 与 `authorization_id`；标注完整性检查；I03、I12 |
| G05 | 未实现阶段不能触发调用 | PASS | `stages.ts`；I16 退出码 2，HTTP 0 |
| G06 | 全样本指标与运行完整性正确 | PASS | `metric-and-quote-validation.md`；`runner.test.ts` S04-02；I18 `INCOMPLETE` |
| G07 | 原始引文、资格统计及双轨有效性接线正确 | PASS | `arms.ts` 接入 `attachQualification`；`runner.test.ts` S04-04/S04-08；`assets/quote-tests/summary.json` |
| G08 | candidate-3 已知事实错误得到修正 | PASS | `dataset-fact-correction.md`；`assets/dataset/fact-checks.txt`；0 error / 0 warning |
| G09 | 实际 CLI 入口集成验收通过 | PASS | `integration-test-results.md`；I01–I18；140 用例通过 |
| G10 | 生产零改动、外部真实模型调用为零 | PASS | `assets/test-logs/production-diff.txt` 0 行；全部运行使用 fixture 或本地模拟 Provider |

## 2. 外部条件

| 编号 | 外部条件 | 结论 | 当前事实 |
|---|---|---|---|
| — | 真实人工标注确认 | BLOCKED | candidate-3 的 48 条仍为 `pending`，记录文件为空 |
| — | 正式数据集冻结 | BLOCKED | 依赖人工标注 |
| — | 真实 Provider / Model 确认 | BLOCKED | 配置仍为 `REPLACE_WITH_*` 占位符 |
| — | 预运行预算批准 | BLOCKED | 授权文件 `approved_max_calls` 为 null |
| — | 主实验预算批准 | BLOCKED | 同上 |

## 3. 汇总

| 结论 | 数量 |
|---|---:|
| PASS | 10 |
| FAIL | 0 |
| NOT_VERIFIED | 0 |
| BLOCKED | 5（外部条件） |

G04 标「机制」：绑定与校验逻辑已验证（I03、I12、`runner.test.ts`），真实数据与真实授权
尚不存在。

## 4. 研究结论

```
INSUFFICIENT_EVIDENCE
```

真实模型实验未执行，不能判定 E2 相对 E0/E1 的优劣。执行入口、数据事实与工程验收已就绪。

## 5. 授权状态

```
HUMAN_ANNOTATION_PENDING
PROVIDER_CONFIGURATION_PENDING
PILOT_EXECUTION_APPROVAL_PENDING
MAIN_EXECUTION_APPROVAL_PENDING
```
