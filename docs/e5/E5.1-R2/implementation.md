# E5.1-R2 实现说明

实施日期：2026-11-30
分支：`fix/e51-r2-final-regression`
父提交：`ef319ec0d6564dff50350bfb8b6ba4f5df8a5f0e`

---

## 1. 正式复习会话创建（F-05）

### 1.1 问题

`createActionSession(courseId)` 以 `practiceActionIntent` 为前提；正式复习只有 `reviewIntent`，因此按钮在发出请求前直接返回。

### 1.2 修复

把「会话创建」从「某个页面的行动 state」中解耦，接收一份显式快照：

```ts
interface ActionSessionLaunch {
    conceptId: string;
    courseId: string;
    action: ActionIntentLink["action"] | "review";
    ticketRef: { current: number };
    isLive: () => boolean;
    setBusy: (busy: boolean) => void;
    onError: (message: string) => void;
    errorKey: "actionIntent.prepareFailed" | "practice.review.createSessionFailed";
}
```

普通推荐与正式复习各自提供：

| 来源 | concept / course | 令牌 | 判活 |
|---|---|---|---|
| 普通推荐 | `actionIntentRef` + `actionData.course` | `actionTicketRef` | concept / action / course 均未变 |
| 正式复习 | `reviewIntentRef` + `review_course_id` | `reviewLaunchTicketRef` | concept / course 未变 |

**为什么复习需要独立启动令牌**：`reviewTicketRef` 在 `currentSessionId` 变化时递增（这是生成/复习意图失效的既有语义）。而 `openSession` 本身就会改变 `currentSessionId`，复用该令牌会让会话创建在 `openSession` 之后自我失效，`busy` 永不复位。`reviewLaunchTicketRef` 只在卸载时递增；「外部切换会话」仍由 `initialSessionId` 比对捕获。

### 1.3 创建后的检查

每个 await 之后检查：

```text
ticket 仍有效
→ 行动身份仍存活（isLive）
→ 页面会话没有在创建期间被别人切走（initialSessionId）
→ learning/start 成功
→ openSession 后再次检查 ticket / isLive
→ loadSessionContext
```

失败（`started === null` 或抛错）时：

- 显示 `coursesStore.feedback.message` 或本地化错误；
- `finally` 复位 `busy`（按令牌）；
- 已合法创建的会话保留，不删除、不回滚；
- 不自动生成复习题。

### 1.4 双击

`sessionLaunchRef` 保证同一时刻只有一个会话创建请求。按钮的 `disabled` 依赖下一次渲染，两个点击可能落在同一 commit 之前，因此需要同步 ref 兜底（R2-107）。

### 1.5 保持的复习契约

未修改：`reviewableState()`、`intent:"review"`、课程身份校验、幂等重放、已有题目继续作答、正式证据机制。创建会话成功不等于复习开始，仍需用户显式点击「生成复习题」。

---

## 2. 教学异步所有权（F-06）

### 2.1 ChatStore 的一次调用终态

`send()` 从 `Promise<void>` 改为 `Promise<ChatSendOutcome>`：

```ts
interface ChatSendOutcome {
    attempted: boolean;
    outcome: "completed" | "error" | "aborted" | "skipped" | "superseded";
    terminalCode: string | null;
    sessionId: string | null;
    clientRequestId: string | null;
    ownerGeneration: number | null;
}
```

判定来源是本次调用自己的 `ActiveStreamOwner`，不是全局 `lastSendOutcome`：

| 终态 | 条件 |
|---|---|
| `completed` | `terminal.type === "done"` 且 `terminal.persisted === true` |
| `error` | `done` 但未持久化；`error` 终态；绑定失败；恢复失败但 owner 仍在 |
| `aborted` | `aborted` 终态（用户停止 / 服务端拒绝） |
| `superseded` | owner 已 detach 或被新请求替换 |
| `skipped` | 空 prompt、已有请求在途、无目标会话（未发请求） |

`lastSendResult` 同步保存最近一次结果，便于诊断；调用方应使用 `await send()` 的返回值，而不是读全局字段。

### 2.2 LearnPage 的边界检查

`startLearnAction()` 在 `chatStore.send()` 前记录：

```ts
const epochAtSend = learnWorkbenchStore.epoch;
const outcome = await chatStore.send(...);
```

返回后依次检查：

```text
actionLaunchToken 未变（未取消、未卸载）
→ learnWorkbenchStore.epoch 未变（没有切走再切回）
→ isCurrent(courseId, sessionId)（课程与会话仍是本次目标）
→ outcome.attempted && outcome.outcome === "completed"
→ outcome.sessionId === sessionId
```

全部通过才 `navigate` 并 `setVerificationOffer`。

`epoch` 复用 `learn-workbench-store` 已有的 `_epoch`（课程选择、URL 应用、关闭会话都会递增），只新增一个只读 getter，不新建聊天状态机。

### 2.3 为什么不能用「最终课程 ID 相同」判断

课程 A → 课程 B → 课程 A 之后，`courseId` 又等于原值，但行动所有权已经丢失。epoch 是单调计数，能区分「从未离开」与「离开后返回」（R2-207）。

---

## 3. 教学终态与验证入口（F-07）

### 3.1 只有成功才发布

`completed` 需要 `done + persisted`。以下都不发布：

| 场景 | 终态 | 行为 |
|---|---|---|
| HTTP / 模型失败 | `error` | 保留错误，恢复卡片，可重试 |
| 用户停止 / 取消 | `aborted` | 不推进，不发布 |
| 流中断且无法恢复 | `error` | 保留失败状态 |
| 切换会话 / 课程后返回 | `superseded` 或 epoch 变化 | 不导航、不发布 |
| 未发出请求 | `skipped` | 不发布 |

### 3.2 失败后的重试

`openSession` 已经把页面切到对话模式，而对话模式没有教学卡片的渲染位置。失败分支因此：

1. `sessionsStore.showWelcomeFromHistory()` 回到欢迎页（**不删除**已创建的会话）；
2. 恢复 `learnAction` 与 URL 的 `actionIntent`；
3. 显示 `actionIntent.teachingIncomplete`；
4. 用户可再次点击「开始针对性学习」。

重试成功后才建立验证入口（R2-308 / BR209）。

### 3.3 刷新恢复的安全降级（R2-310 / R2-311 / R2-313）

R1 的 `verificationFromLocation()` 只要 URL 带 `action=learn` 与 `session` 就重建入口。URL 只证明意图，不能证明「这次教学已经成功」，因此：

- 删除 URL → 验证入口的重建；
- 初始状态为 `null`；
- Back/Forward 只恢复教学卡片（`learnAction`），不恢复验证入口；
- 刷新后入口消失，教学卡片可重新开始。

这是任务 §7.5 明确允许的安全降级：不为了刷新体验而伪造教学成功。

### 3.4 未修改

未引入第二套流式状态机；未修改 `lastSendOutcome` 对既有编辑/重发流程的语义；未改变聊天消息的持久化与历史显示。

---

## 4. 服务端题型边界（F-08）

`sessions.ts` 的推荐行动门禁改为两段：

```ts
const suggestedKind = resolution.recommendation.suggested_kind;
if (suggestedKind) {
    if (!candidate.kind) return 409 "learning_action_kind_required";
    if (candidate.kind !== suggestedKind) return 409 "learning_action_kind_mismatch";
}
```

选择「拒绝缺省」而不是「服务端补全」，原因：

- 补全会改变请求语义，需要重新定义请求指纹与幂等键，容易让同一 `request_id` 在补全前后指向不同题目；
- 前端推荐练习本来就携带 `suggested_kind`，拒绝缺省不影响正常 UI；
- 普通练习（无 `learning_action`）完全不走该分支，保持自由选择/省略题型。

拒绝发生在模型调用与题目写入之前：R2-403 断言 `providerCalls` 不变。

### 4.1 知识点名称

`concept_id` 始终是证据与题目身份；`concept` 是提示文本。名称可信时前端发送档案名称，不可信时要求用户确认（E5.1 T06）。未新增名称强制校验，理由与证据见 `source-audit.md` §5。

---

## 5. 历史兼容

| 契约 | 处理 |
|---|---|
| `send()` 调用方 | 返回值从 `void` 变为结构体；`await` 忽略返回值的调用方无需修改 |
| 普通聊天 | `outcome` 参与判断的只有教学行动；普通聊天仍只关心消息流 |
| 历史练习请求 | 无 `learning_action`，不进入题型新分支；R2-405 通过 |
| 已提交请求重放 | 门禁仍在 replay 之后；R110 / R314 通过 |
| 旧验证入口 URL | 不再自动恢复；刷新后回到教学卡片，属安全降级 |
| 正式复习 | 规则、`intent`、证据、幂等均未改 |

---

## 6. 未采用方案及原因

| 方案 | 未采用原因 |
|---|---|
| 为复习按钮复制一份 `practiceActionIntent` | 会伪造行动来源，且两套 state 容易再次分叉 |
| 让 `createActionSession` 内部读 `reviewIntent` 做分支 | 隐藏耦合；参数化快照更易测试与审阅 |
| 用 `lastSendOutcome` 判断本次教学 | 全局可变，后续请求会覆盖，无法证明「本次」 |
| 给 `chat-store` 新增 `sendWithOutcome()` | 会让调用方分裂成两套入口；直接返回结构体更一致 |
| 用最终 `courseId` 判断是否切走 | 切走再切回会误判（R2-207） |
| 刷新后从 URL 恢复验证入口 | URL 不是教学成功证据（R2-310/311） |
| 服务端补全缺失题型 | 会改变请求语义与指纹/幂等契约 |
| 强制校验 `concept` 文本与档案名称一致 | 会破坏 T06 的用户确认名称路径，且不改变证据身份 |
