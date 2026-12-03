# 非 stream `/api/chat` 教学路径核查（N01–N05）

## 1. 代码语义

`apps/learning-agent/src/server/routes/chat.ts` 的非 stream 分支：

```text
learningAction.target 存在
  → beginTeachingTarget(sessionId, { executionId: chat_<uuid>, target })
  → runPromptInSession(sessionPath, prompt, ...)
  → 成功返回后 completeTeachingTarget(sessionId, executionId)
  → 失败 catch → abandonTeachingTarget
```

与 stream 路径的差异：非 stream 没有 `confirmTurnPersistence()` 对 session revision / 消息数做显式确认，而是在 `runPromptInSession` 返回后直接 complete。`runPromptInSession` 内部 `runPrompt` 调用 agent session 的 `prompt`，持久化失败会抛错；本实验用只读 session 文件验证该失败路径。

## 2. 实验结果

真实 server、真实 `/api/chat`、真实 session 文件、确定性 fixture；结果 `assets/non-stream/n-results.json`。

| 编号 | 场景 | 实际结果 | 预期 | 结论 |
|---|---|---|---|---|
| N01 | 正常针对性教学，Assistant 回复持久化 | HTTP 200；消息 3→6；offer target=M1，`teaching_completed_at` 存在 | 允许正式邀请 | PASS |
| N02 | Provider 调用失败（500） | HTTP 500；offer 为空 | 不产生邀请 | PASS |
| N03 | Assistant 回复未成功持久化（session 文件只读） | HTTP 500 `EPERM`；消息数 3→3；offer 为空 | 不产生邀请 | PASS |
| N04 | 普通教学（无 `misconception_id`） | HTTP 200；offer 为空 | 不产生具体误区邀请 | PASS |
| N05 | 教学过程中目标变化（先 M1 后 M2） | 两次 200；两个不同邀请；最终 target=M2；旧邀请接受 409 `teaching_offer_mismatch` | 不错误确认其他执行 | PASS |

N05 的最终 invite 目标与第二次教学一致；旧 invite 不能接受，说明 `completeTeachingTarget` 的 `teaching_execution_id` 匹配生效。

## 3. 边界

- 非 stream 路径**支持**正式针对性教学，不是"不能绕过门禁"的只读接口；N01 证明确实会产生邀请。
- 其完成判定没有 stream 路径的 `persistence.persisted` 显式复查；实测持久化失败会抛错并 abandon，因此没有虚假邀请。该差异登记为 L15（非阻塞）。
- 非 stream 不改变 F02 的邀请契约：客户端仍只能回显 `teaching_offer_id`，目标/知识点/课程由服务端存储邀请决定。

## 4. 结论

N01–N05 全部通过；未发现非 stream 路径可以产生虚假正式邀请的实际缺陷。
