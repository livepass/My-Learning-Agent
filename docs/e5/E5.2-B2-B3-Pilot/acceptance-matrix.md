# 验收矩阵 G01–G12

状态只允许 `PASS` / `FAIL` / `NOT_VERIFIED` / `BLOCKED`。没有执行真实预运行时 G08–G11 不得登记为通过。

| 编号 | 验收要求 | 结论 | 证据 |
|---|---|---|---|
| G01 | 严格预算下特殊中断恢复通过 | PASS | `p0-execution-protection.md`；P01–P06；`accounting.ts`；`assets/test-logs/experiment-tests.txt` |
| G02 | 原始响应及结果完整性校验通过 | PASS | `response.ts`、`integrity.ts`；P0-02 六例；指标入口篡改用例 |
| G03 | 正式人工标注校验与 Pilot 标签来源区分正确 | PASS | P07–P10；`authorization.ts` 双分支；`gold-freeze-refused.json` |
| G04 | 授权撤销、持久化停止及费用限制有效 | PASS | P11–P13b；`stopped.json`；每次请求前复核 |
| G05 | 实际实验源码已冻结 | PASS | `assets/git/delivery.txt`：commit / tree / 32 文件清单哈希 |
| G06 | 正式 48 条样本真实人工确认 | BLOCKED | `annotation-records.jsonl` 为空；`HUMAN_ANNOTATION_PENDING` |
| G07 | Provider、Model 与实际参数得到确认 | BLOCKED | proposal 状态 `PROPOSAL_PENDING_USER_CONFIRMATION` |
| G08 | Pilot 获得单独授权 | BLOCKED | `pilot-authorization.pending.json` 全部为 null |
| G09 | Pilot 原始运行记录完整 | BLOCKED | 未执行真实运行，无记录 |
| G10 | 真实调用未超过批准预算 | BLOCKED | 真实调用 0 次；无批准预算可对照 |
| G11 | 预运行技术问题及语义风险得到如实分析 | BLOCKED | 无真实数据可分析；`pilot-plan-review.md` 说明 |
| G12 | 生产机制零改动 | PASS | `assets/test-logs/production-diff.txt` 0 行；十个生产文件 numstat 全 0 |

## 汇总

| 结论 | 数量 |
|---|---:|
| PASS | 6（G01–G05、G12） |
| FAIL | 0 |
| NOT_VERIFIED | 0 |
| BLOCKED | 6（G06–G11） |

## 外部条件

| 条件 | 结论 | 当前事实 |
|---|---|---|
| 正式 48 条人工标注 | BLOCKED | 记录文件为空 |
| 正式数据集冻结 | BLOCKED | 依赖人工标注；冻结脚本已拒绝 |
| Provider / Model 确认 | BLOCKED | proposal 未确认 |
| 计价规则与费用上限 | BLOCKED | `input/output_price` 为 null |
| 12 次预运行授权 | BLOCKED | 授权文件 pending |
| 156 次主实验授权 | BLOCKED | 不随 Pilot 自动授权 |

## 研究结论

```
INSUFFICIENT_EVIDENCE
```

真实模型预运行未执行，不能判断 E2 相对 E0/E1 的价值。执行保护、数据事实与工程验收已就绪。
