# E5.2-B2-B3-Pilot-P2 最终报告

## 1. 基线

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` |
| 分支 | `feat/e52-b2-diagnostic-assessment` |
| 起始 HEAD | `2bb354c886f3fe102ea8019a67c2a6e5cfd366ee`（tree `2913bd5…`） |
| 本轮源码提交 | `3e6aaf3d73f6e8c04e43207c70061726b197b751` |
| 本轮源码 tree | `1b5ac184ace2d286fd822dfccc32e69a1bdab2cd` |
| 源码清单 SHA256 | `d274f149456f4cdbe1722fb507abf7caa42a2a94cfe014e15e794200b5bc94b7`（38 文件） |
| 远程 main | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb`（未修改） |
| 真实模型调用 | **0** |

P1 的三个身份（`cf2331f` / `e1deb7d` / `d53faab…`）只用于历史核对，未用于本轮授权。

## 2. 二十问

### 1. P1 当前的执行阻塞是否已经解决？

代码层面的四项阻塞已解决：输出上界不含思考、逐请求复核不完整、动态 Prompt 未进入预算、原始响应未留存。剩余阻塞是外部的：凭证未设置、授权未批准。

### 2. 输出 Token 费用保护是否覆盖真实思考 Token？

是。`max_tokens` 已弃用（不含思考），改为 `max_completion_tokens = 4000`（含思考与回复），每次再加官方 10 token 偏差，单次输出预留 4010。

### 3. 每次请求是否重新确认完整授权绑定？

是。21 个字段逐项比较，另加费用核验文件重哈希与累计预留检查（F04–F06）。

### 4. 实际动态 Prompt 是否进入费用预算？

是。预留由 `Buffer.byteLength(实际 prompt) + 64` 计算，不再使用固定计划余量（F07）。

### 5. 用户是否明确批准真实模型调用？

**否。** 授权文件仍为 `pending`，未填写批准人、时间、预算。

### 6. 实际 Provider、Model、地区和推理参数是什么？

`bailian` / `qwen3.8-flash` / `https://dashscope.aliyuncs.com/compatible-mode/v1` / 中国北京。参数：`max_completion_tokens 4000`、`stream false`；temperature/top_p/seed/思考参数均不发送。

### 7. 实际执行了多少次真实模型请求？

0。

### 8. 三个诊断计划结构是否全部合法？

未知。未执行真实请求。

### 9. 三个计划是否具有合理的目标认知语义？

未知。无真实计划可审。

### 10. E0/E1/E2 是否能够正常输出？

未知。离线 mock 通过只证明链路，不证明真实模型能力。

### 11. E2 的服务端推导是否正确执行？

未知。真实执行后才可验证。

### 12. 是否发现真实引文但语义判断错误？

未执行，无数据。

### 13. 是否发现普通评分与专项诊断之间的异常冲突？

未执行，无数据。

### 14. 实际失败发生在哪个层次？

未执行，无失败。

### 15. 实际 Token 和延迟是多少？

未测量。不填 0 冒充测量值。

### 16. 费用预留、usage 估算费用及实际账单分别是多少？

预留机制已实现，但未执行，预留总额为 0。usage 估算无数据。**账单尚未核实。**

### 17. 是否具备开展正式 156 次对照实验的资格？

不具备。需先完成 Pilot 技术验收并单独授权 Main。

### 18. 是否保持生产机制和正式数据不变？

是。生产目录 0 行改动（F13）；gold-v1、人工标注、rubric 修订哈希与 P1 一致。

### 19. 是否仍存在执行阻塞？

是：`B2B3_MODEL_API_KEY` 未设置；12 次调用未批准；费用上限未批准绑定。

### 20. 下一步需要用户批准什么？

见 `pilot-authorization-request.md` §6：Provider/Model/地区、4000 输出预算、不发送思考参数、12 次调用、0.05 USD 上限、设置凭证。

## 3. 测试与工程验证

| 项 | 结果 |
|---|---|
| 实验测试 | 14 文件 / 218 用例通过（含 P2 新增 23 例） |
| 实验脚本类型检查 | 退出码 0 |
| `npm run build` | 成功 |
| `git diff --check` | 退出码 0 |
| 生产目录差异 | 0 行 |
| 真实模型调用 | 0 |

未重跑完整生产测试与浏览器验收（未修改生产代码，任务书 §五 不要求）。

## 4. 验收矩阵

`acceptance-matrix.md`：G01、G04（机制）、G05、G11（机制）、G12、G13、G14、G15 PASS；G02、G03 BLOCKED；G06–G10 NOT_VERIFIED。

## 5. 状态登记

```
PILOT_EXECUTION_PREPARATION_PASS
PILOT_EXECUTION_APPROVAL_PENDING
EXTERNAL_REAL_MODEL_CALLS_ZERO

MAIN_NOT_STARTED
B3_NOT_STARTED
PRODUCTION_MECHANISM_UNCHANGED
```

适用**情况 E**（未获授权）。不登记 `PILOT_TECHNICAL_PASS`——真实 Pilot 未执行。

## 6. 研究结论

```
INSUFFICIENT_EVIDENCE
```

## 7. 下一步

1. 用户确认 `pilot-authorization-request.md` 的六项。
2. 设置 `B2B3_MODEL_API_KEY`。
3. 用户批准后填写 `pilot-authorization.json`。
4. 重跑预检至 `ready_for_real_calls: true`。
5. 执行 12 次 Pilot，按 G01–G05 分析。
