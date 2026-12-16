# P3 验收矩阵

| 编号 | 验收内容 | 结论 | 证据 |
|---|---|---|---|
| G01 | 冻结数据保护 | PASS | 五个资产哈希与 P1 一致 |
| G02 | 源码身份 | PASS | 授权绑定 `54d28f0` / `9ca8ea` / `8e569be…`，预检源码清洁 |
| G03 | 用户授权 | PASS | 12 次 / 59,701 tokens / 1.32 CNY，仅 pilot |
| G04 | 费用保护 | PASS | 预留 0.94022 < 1.32；Token 预留 39,842 < 59,701 |
| G05 | 调用预算 | PASS | 实际 9 次，未超 12 |
| G06 | Provider 兼容性 | PASS | 9/9 HTTP 200，返回 `qwen4-max`，含 usage 与 reasoning_tokens |
| G07 | 计划结构 | **FAIL** | 3/3 `invalid_plan`：indicator_id 大写 |
| G08 | 评分接口 | PASS（部分） | E0/E1 共 6 次全部合法；E2 因计划失败未执行 |
| G09 | E2 确定性推导 | NOT_VERIFIED | 无 E2 结果 |
| G10 | 计划及证据语义 | 内容 PASS / 结构 FAIL | 语义审核见 `pilot-results.md` §6 |
| G11 | 实验可追溯性 | PASS | 请求体、原始响应、双哈希、request id、usage 全部留存 |
| G12 | 主实验费用估算 | 见 `pilot-cost-analysis.md` | 已按实测重算 |
| G13 | 生产机制 | PASS | 生产目录 0 行改动 |
| G14 | Main 实验 | PASS（未开始） | — |
| G15 | B3 研发 | PASS（未开始） | — |

## 状态

```
PILOT_TECHNICAL_NOT_PASS
MAIN_EXECUTION_NOT_READY
EXTERNAL_REAL_MODEL_CALLS_9
```

适用**情况 B**（技术未通过）。失败层次：**实验适配层 Prompt 缺少 indicator_id 格式约束**，不是模型接口、解析器、费用统计或服务端推导问题。
