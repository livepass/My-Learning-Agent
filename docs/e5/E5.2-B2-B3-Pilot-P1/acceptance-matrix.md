# 验收矩阵 G01–G16

状态只使用 `PASS` / `FAIL` / `BLOCKED` / `NOT_VERIFIED`。准备授权申请不等于真实执行已通过。

| 编号 | 验收项目 | 结论 | 证据 |
|---|---|---|---|
| G01 | 人工标签导入 48/48 准确 | PASS | `assets/annotations/annotation-records.jsonl`；F01 |
| G02 | 候选标签差异与本任务一致（5 / 2 / 5） | PASS | `assets/annotations/annotation-disagreements.jsonl`；F02 |
| G03 | Rubric 修订同题四条统一 | PASS | `assets/dataset/rubric-revisions.json`；F03 |
| G04 | 证据及属性与最终审核一致 | PASS | 冻结时逐条校验引文；`gold-dataset-review.md` §7 |
| G05 | 人工审核来源：AI 辅助、用户确认、单标注者 | PASS | `annotation-records.jsonl` 字段；`annotation-confirmation-summary.md` |
| G06 | 提示信息公平：三组同一合法信息范围 | PASS | `execution-protection-closure.md` §5；F05 |
| G07 | gold-v1 冻结：数据校验全部通过 | PASS | `assets/dataset/gold-v1-manifest.json`：0 errors / 0 warnings |
| G08 | 配置及阶段门禁不可绕过 | PASS | F06、F07；`authorization.ts` |
| G09 | 完整响应保护专项验证通过 | PASS | F08；`response.ts` / `integrity.ts` |
| G10 | Provider 与 Model 官方资料核实 | PASS（官方资料）/ NOT_VERIFIED（实际接口） | `provider-model-verification.md` |
| G11 | 费用保护：有可靠计价及可执行约束 | PASS | `pilot-cost-estimation.md`；F09 |
| G12 | Pilot 数据：3 条独立样本 | PASS | `pilot-execution-readiness.md` §1；0 重叠 |
| G13 | Pilot 授权申请：12 次预算，尚未批准 | PASS（申请就绪）/ BLOCKED（未批准） | `assets/authorization/pilot-authorization.pending.json` |
| G14 | 真实模型调用 0 次 | PASS | 本轮无任何外部请求；预检 `sends_requests: false` |
| G15 | 生产机制零改动 | PASS | `git diff` 生产目录 0 行；`assets/test-logs/production-diff.txt` |
| G16 | Git 及源码冻结：真实身份与证据一致 | PASS | `assets/git/delivery.txt`（提交后回填） |

## 汇总

| 结论 | 数量 |
|---|---:|
| PASS | 14（G01–G09、G11、G12、G14、G15、G16；G10 资料部分、G13 申请部分计入） |
| FAIL | 0 |
| BLOCKED | 1（G13 批准本身） |
| NOT_VERIFIED | 1（G10 实际接口兼容性） |

## 阶段结论

**情况 A 的就绪项已满足，但授权本身仍待用户批准**：

```
HUMAN_ANNOTATION_CONFIRMED
AI_ASSISTED_HUMAN_REVIEW
FORMAL_DATASET_FROZEN

FORMAL_SAMPLES_48
FORMAL_QUESTIONS_12
FORMAL_TARGETS_6

PILOT_REFERENCE_DATA_READY
PILOT_EXECUTION_CONFIGURATION_READY
PILOT_COST_LIMIT_VERIFIED
PILOT_EXECUTION_PREPARATION_PASS

PILOT_EXECUTION_APPROVAL_PENDING

EXTERNAL_REAL_MODEL_CALLS_ZERO
MAIN_NOT_STARTED
B3_NOT_STARTED
PRODUCTION_MECHANISM_UNCHANGED
```

`PILOT_EXECUTION_PREPARATION_PASS` 指代码与材料已就绪（F01–F09 通过、预检除外部条件外全部通过）。它不代表已获批准，也不代表真实模型可用。`PILOT_EXECUTION_APPROVAL_PENDING` 是本轮的真实状态。

## 研究结论

```
INSUFFICIENT_EVIDENCE
```

真实模型调用 0 次，不能判断 E2 相对 E0/E1 的价值。
