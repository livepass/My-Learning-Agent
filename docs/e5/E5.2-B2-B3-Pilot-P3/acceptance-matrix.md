# P3 验收矩阵

| 编号 | 验收内容 | 结论 | 证据 |
|---|---|---|---|
| G01 | 冻结数据保护 | PASS | 五个资产哈希与 P1 一致 |
| G02 | 源码身份 | PASS | 授权绑定 `e6a9075` / `208c7f2` / `8e569be…`，预检源码清洁 |
| G03 | 用户授权 | PASS | `pilot-authorization.json` 已批准，12 次 / 59,701 tokens / 1.32 CNY |
| G04 | 费用保护 | PASS | 费用 + Token 双上限已绑定批准；F04 |
| G05 | 调用预算 | PASS（机制） | 12 次上限 |
| G06 | Provider 兼容性 | NOT_VERIFIED | 未发真实请求 |
| G07 | 计划结构 | NOT_VERIFIED | 未发真实请求 |
| G08 | 评分接口 | NOT_VERIFIED | 未发真实请求 |
| G09 | E2 确定性推导 | NOT_VERIFIED | 未发真实请求 |
| G10 | 计划及证据语义 | NOT_VERIFIED | 未发真实请求 |
| G11 | 实验可追溯性 | PASS（机制） | 请求/响应/双哈希/usage；P2 F10 |
| G12 | 主实验费用估算 | PASS（初步） | 819,453 tokens / 17.59 CNY |
| G13 | 生产机制 | PASS | 生产目录 0 差异 |
| G14 | Main 实验 | PASS（未开始） | — |
| G15 | B3 研发 | PASS（未开始） | — |

## 专项测试

F01–F05 全部 PASS；实验测试 15 文件 / 233 用例通过。

## 状态裁定

```
PILOT_EXECUTION_BLOCKED_AT_PREFLIGHT
EXTERNAL_REAL_MODEL_CALLS_ZERO
MAIN_NOT_STARTED
B3_NOT_STARTED
PRODUCTION_MECHANISM_UNCHANGED
```

授权已批准，但预检因 `B2B3_MODEL_API_KEY` 缺失未通过；按门禁要求未执行任何真实调用。不登记 `PILOT_TECHNICAL_PASS`。
