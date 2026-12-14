# Pilot 真实执行结果（P3）

## 状态

```
NOT_EXECUTED
```

未执行真实模型调用（0 次），用户尚未批准。

不填充模拟结果。真实执行后记录：

- 逐请求审计（call_id、task、arm、模型、双哈希、status、finish_reason、输入/输出/思考 Token、延迟、预留费用与 Token）。
- 统计：调用数、成功/失败/未知、总 Token、平均与最大延迟、预留总额、usage 估算、免费额度消耗与剩余。
- 三个计划的结构与语义审核。
- 三组评分与诊断对照。
- E2 证据语义审核。

## 结论限制

即使执行完成，核心研究结论仍为 `INSUFFICIENT_EVIDENCE`。
