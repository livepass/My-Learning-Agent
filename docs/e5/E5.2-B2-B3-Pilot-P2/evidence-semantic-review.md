# E2 证据语义审核

## 状态

```
NOT_EXECUTED
```

未执行真实模型调用，没有真实逐指标观察可审。

## 审核层次（真实生成后使用）

| 层次 | 审查内容 |
|---|---|
| 引文真实性 | 引文是否真实存在于当前作答 |
| 语义相关性 | 引文是否与对应指标相关 |
| 方向正确性 | 是否真正支持或反驳对应指标 |
| 上下文完整性 | 是否存在断章取义 |
| 证据资格 | 是否符合服务端证据准入条件 |
| 推导一致性 | 最终 verdict 是否符合有效证据组 |

## 错误定位

```
PLAN_SEMANTIC_ERROR
OBSERVATION_SEMANTIC_ERROR
EVIDENCE_QUALIFICATION_ERROR
DETERMINISTIC_DERIVATION_ERROR
ORDINARY_SCORING_ERROR
PROVIDER_OUTPUT_ERROR
```

不得仅因最终标签不一致就判定服务端推导逻辑有误。
