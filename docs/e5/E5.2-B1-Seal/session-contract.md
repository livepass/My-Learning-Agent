# 教学与练习会话契约

## 1. 实际产品路径

```text
AI 学习页面（LearnPage）
  ↓ 同一 sessionId
同一底层学习会话（session file）
  ↓ 服务端 teaching_offer（teaching_session_id = 该会话）
练习页面（PracticePage）
  ↓ 同一 sessionId
正式出题（intent=misconception_verification, repair_offer_id）
```

## 2. 证据

| 事实 | 代码 / 证据 |
|---|---|
| 教学后保留同一会话 | `LearnPage.tsx` 教学完成后 `navigate("learn", { learn: { session: sessionId } })`；`verificationOffer.sessionId` 与当前会话比较 |
| 点击邀请不切换会话 | `openVerificationPractice` 调用 `navigate("practice", { actionIntent })`，未传新 session；PracticePage 使用 `sessionsStore.currentSessionId` |
| 邀请绑定教学会话 | `server/routes/sessions.ts`：`offer.teaching_session_id !== basename(sessionPath)` → 409 `teaching_offer_mismatch` |
| 其他会话邀请被拒 | 独立 HTTP V4/V8：409 `teaching_offer_mismatch` |
| 页面切换 ≠ 会话切换 | 浏览器 S2：从 LearnPage 点击邀请进入 PracticePage，题目冻结同一 M1，未新建会话 |
| 正常流程不依赖跨会话转移 | 浏览器 S1/S2 全流程在同一会话内完成；跨会话转移没有产品入口 |

## 3. 明确结论

- 当前产品采用"同一底层学习会话 + 权威 `teaching_offer` + 练习页"的契约；
- 页面切换不改变底层会话；
- 权威邀请只绑定实际教学会话；
- 不支持任意独立会话之间的邀请转移；
- 其他会话的邀请必须被拒绝，实际实现为 409；
- 正常使用流程不依赖跨会话邀请迁移。

## 4. 限制

跨独立会话的邀请转移未实现（L12）。如果未来产品需要"在教学会话 A 完成教学、在另一个练习会话 B 验证"，需要新增明确的交接契约（例如服务端显式转移/复制邀请并校验学习者与课程），不能靠放宽 `teaching_session_id` 检查来实现。
