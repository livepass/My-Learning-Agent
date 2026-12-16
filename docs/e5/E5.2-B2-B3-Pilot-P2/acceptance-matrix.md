# P2 验收矩阵

状态只使用 `PASS` / `FAIL` / `BLOCKED` / `NOT_VERIFIED`。

| 编号 | 验收内容 | 结论 | 证据 |
|---|---|---|---|
| G01 | 冻结数据保护 | PASS | 五个资产哈希与 P1 一致；`pilot-execution-readiness.md` §1 |
| G02 | 源码身份 | BLOCKED | 修复已提交，授权待批准；预检在提交后回填 |
| G03 | 用户授权 | BLOCKED | `pilot-authorization.pending.json` 全 null |
| G04 | 费用保护 | PASS（机制）/ BLOCKED（批准） | 逐请求预留 + 累计检查；F07–F09 |
| G05 | 调用预算 | PASS（机制） | `PILOT_MAX_CALLS = 12`；F08 |
| G06 | Provider 兼容性 | NOT_VERIFIED | 未发真实请求 |
| G07 | 计划结构 | NOT_VERIFIED | 未发真实请求 |
| G08 | 评分接口 | NOT_VERIFIED | 未发真实请求 |
| G09 | E2 确定性推导 | NOT_VERIFIED | 未发真实请求 |
| G10 | 计划及证据语义 | NOT_VERIFIED | 未发真实请求 |
| G11 | 实验可追溯性 | PASS（机制） | 请求体、响应体、双哈希、request id、usage；F10 |
| G12 | 主实验费用估算 | PASS（初步） | 基于 156 次与 4010 输出上界；`pilot-cost-analysis.md` §5 |
| G13 | 生产机制 | PASS | F13 断言生产目录 0 差异 |
| G14 | Main 实验 | PASS（未开始） | 无 main 运行目录、无 main 授权 |
| G15 | B3 研发 | PASS（未开始） | 未修改 B3 相关代码 |

## 离线专项测试

| 编号 | 测试 | 结果 |
|---|---|---|
| F01 | 完整输出限制参数 | PASS |
| F02 | 三组及计划参数一致 | PASS |
| F03 | 思考 Token 计费 | PASS |
| F04 | 运行中改费用上限 | PASS |
| F05 | 运行中改费用文件 | PASS |
| F06 | 修改授权绑定字段 | PASS |
| F07 | 计划超余量按实际请求核对 | PASS |
| F08 | 累计费用超限前停止 | PASS |
| F09 | 超时后预算恢复 | PASS |
| F10 | 完整响应记录与哈希 | PASS |
| F11 | 缺失凭证或授权 | PASS |
| F12 | Pilot 与 Main 资产隔离 | PASS |
| F13 | 生产诊断机制差异 | PASS |

实验测试：14 文件 / 218 用例通过。

## 状态裁定

用户尚未批准真实模型调用，因此适用**情况 E**：

```
PILOT_EXECUTION_PREPARATION_PASS
PILOT_EXECUTION_APPROVAL_PENDING
EXTERNAL_REAL_MODEL_CALLS_ZERO
```

不登记 `PILOT_TECHNICAL_PASS`——真实 Pilot 未执行，不能声称接口、计划或评分已通过。
