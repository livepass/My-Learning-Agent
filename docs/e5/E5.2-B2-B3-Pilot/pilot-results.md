# 预运行结果

## 1. 状态

```
PILOT_NOT_EXECUTED
EXTERNAL_REAL_MODEL_CALLS_ZERO
PILOT_EXECUTION_APPROVAL_PENDING
```

预运行没有执行。原因不是技术故障，而是尚未获得 12 次调用的单独授权，且费用上限无法验证。

## 2. 实际外部请求次数

```
0
```

证据：`assets/call-ledger/` 下没有任何真实运行的账本；本轮所有运行都使用本地模拟 Provider 或
fixture，其账本位于临时目录并在测试结束后删除。

## 3. 预检结果

`assets/preflight/preflight-report.json` 实测：

| 条件 | 结果 |
|---|---|
| EXPERIMENT_SOURCE_CLEAN | true（提交 `7238540` 上重跑，清单文件无未提交改动） |
| EXPERIMENT_SOURCE_MANIFEST | true（`783dbed2…`，32 文件） |
| PILOT_DATASET_PRESENT / VALID | true / true |
| PILOT_REFERENCE_LABELS_REVIEWED | true（3/3 登记为 `PILOT_REFERENCE_LABEL`） |
| PROVIDER_CONFIGURATION_READY | false（proposal 未确认） |
| PROVIDER_CREDENTIAL_PRESENT | false（环境变量未设置） |
| PILOT_EXECUTION_AUTHORIZED | false（授权 pending） |
| PILOT_COST_LIMIT_VERIFIED | false（无批准费用上限） |
| PILOT_GATE | false（上述条件共同导致） |

`ready_for_real_calls: false`。

## 4. 三份诊断计划

未生成。计划只能在真实调用后产生；fixture 计划不作为预运行证据。

## 5. 三组评分

未执行。E0 / E1 / E2 的真实结果均不存在。

## 6. 结构化输出有效性

无数据。不报告「全部有效」或「部分无效」。

## 7. 计划语义审核

无对象。见 `pilot-plan-review.md`。

## 8. 原始引文审核

无数据。引文语义正确性只能在真实回复上检查。

## 9. Token 与延迟

未测量。不填 0。

## 10. 主实验费用估算

见 `main-execution-estimation.md`：规模固定为 156 次，费用数值依赖预运行实测，当前为
`NOT_VERIFIED`。

## 11. 剩余风险

| 风险 | 说明 |
|---|---|
| 模型结构化输出不稳定 | 只有真实调用能暴露；预运行正是为此设计 |
| 计划语义偏离 | 结构校验通过但语义错误，需要人工审核 |
| 费用不可控 | 缺少计价规则；已阻塞真实运行 |
| 数据未人工确认 | 正式 48 条仍 `pending`，主实验不能开始 |
| 单标注者 | 若只有一人审核，需登记 `single_annotator` |

## 12. 结论

```
PILOT_TECHNICAL_PASS / NOT_PASS / PLAN_SEMANTIC_RISK / ABORTED 均未产生
```

等待用户批准 12 次预运行预算并确认 Provider/Model/计价规则。
