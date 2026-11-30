# E5.1-R2 源码审查与缺陷复现

审查日期：2026-11-30
任务：E5.1-R2 正式复习入口回归与教学终态保护专项修复 v1
原则：先复现、再修改；只修本轮四个问题及由其直接暴露的执行边界，不扩大 E5.2 范围。

---

## 1. 实际开发基准（A1）

| 项目 | 值 |
|---|---|
| 当前 main | `8f9ccaedc2b1889b8aa9aa7f16534fdcdd5bbf07`（与任务书一致） |
| R1 父分支 | `fix/e51-r1-action-execution-safety` |
| R1 最新提交 | `ef319ec0d6564dff50350bfb8b6ba4f5df8a5f0e`（与任务书一致） |
| R1 Git Tree（复核） | `811cac8d16bb97197454652b64cbd3a4f2c2415b`（与任务书一致） |
| `origin/feat/e51-recommendation-action-loop` | `3f694c389cb41f9198edfb8d7cee3a53602d3f71`（未变化） |
| R2 开发分支 | `fix/e51-r2-final-regression`（从 `ef319ec` 创建） |
| `git merge-base HEAD origin/main` | `3f694c3`（main 只比 R1 多 E5.1 的空合并提交） |
| 工作区 | 从 clean 的 R1 提交开始；R2 改动未提交 |

`git fetch origin --prune` 未发现新的 main 提交或 R1 分支变化，因此不需要重定基准，也不从 main 重建一个缺失 R1 的版本。

### 1.1 阅读的原有材料（A2）

```text
docs/e5/E5.1-acceptance.md
docs/e5/E5.1-R1/source-audit.md
docs/e5/E5.1-R1/implementation.md
docs/e5/E5.1-R1/implementation-map.md
docs/e5/E5.1-R1/acceptance.md
docs/e5/E5.1-R1/browser-validation.md
docs/e5/E5.1-R1/learning-validation.md
docs/e5/E5.1-R2/../E5.1-R1/assets/（全部证据）
```

R1 的历史结论与失败日志保持原样，本轮只追加 R2 状态说明。

---

## 2. F-05 至 F-08 源码审查与修复前复现（A3）

### F-05 跨课程正式复习的目标课程会话创建按钮无效

**源码结论：已确认回归路径。**

`PracticePage.tsx` 的 `createActionSession(courseId)` 第一行读取 `practiceActionIntent`：

```ts
const createActionSession = async (courseId: string) => {
    const intent = practiceActionIntent;
    if (!intent) return;
    ...
};
```

正式复习页面只携带 `reviewIntent`（URL 的 `intent=review&review_concept_id=...&review_course_id=...`），`practiceActionIntent` 为 `null`，函数在发出任何请求前直接返回：按钮没有 loading、没有错误、没有会话。

**修复前复现**（`assets/reproduction/F05-review-session-before.txt`）：

- 构造课程 A 会话 + 课程 B 到期复习；
- 点击「在《…》新建练习会话」；
- `coursesStore.startLearning` **从未被调用**（1 failed）。

这符合任务书的源码判断，不是推测。

### F-06 教学返回后的迟到导航

**源码结论：已确认保护缺口。**

`LearnPage.tsx` 的 `startLearnAction()` 在 `await chatStore.send(...)` 之后直接执行：

```ts
await chatStore.send(prompt, undefined, sessionId, undefined, undefined, learningAction);
navigate("learn", { history: "replace", learn: { courseId, session: sessionId }, ... });
setVerificationOffer({ ... });
```

`chatStore.send()` 是一个长异步边界。点击时的 `actionLaunchToken` 只在取消或卸载时递增，课程切换（`learnWorkbenchStore.selectCourse`）不会使它失效；`send` 返回后也没有再次检查课程、会话或工作台 epoch。

**修复前复现**（`assets/reproduction/F06-F07-teaching-terminal-before.txt`）：

- deferred promise 控制 `chatStore.send`；
- 等待期间切到课程 B，再切回课程 A；
- release 后 `navigate` 被调用 **1 次**（迟到导航），验证入口被写入。

用「切走再切回」而不是只切走，正是为了证明「最终课程 ID 相同」不能作为所有权证据（任务 §6.5 / R2-207）。

### F-07 教学失败后错误出现验证练习入口

**源码结论：已确认保护缺口。**

`chatStore.send()` 的公开签名是 `Promise<void>`。HTTP 失败、模型失败、流中断等路径会设置 `this.lastSendOutcome = "error"`，然后**正常 resolve**。调用方无法区分「本轮已持久化成功」与「本轮失败但 promise 结束」，于是失败教学同样执行 `navigate` 与 `setVerificationOffer`。

**修复前复现**（同一日志）：

- `send` 注入 `outcome: "error"` 的终态（旧代码忽略返回值）；
- 页面仍渲染出「进行验证练习」按钮（`expected <button> to be null`）。

同时确认：`lastSendOutcome` 是全局可变字段，后续请求会覆盖它，不能直接作为「本次调用」的判据。

### F-08 推荐出题服务端题型缺省边界

**源码结论：已确认可绕过路径。**

`server/routes/sessions.ts` 原判断：

```ts
if (candidate.kind && resolution.recommendation.suggested_kind
    && candidate.kind !== resolution.recommendation.suggested_kind) { ... }
```

`candidate.kind` 缺失时整个比较被跳过。`question-service.ts` 随后只在 `request.kind` 存在时才把题型写进模型提示（`...(request.kind ? { kind: request.kind } : {})`），模型可以自由返回 `free_recall`。

**修复前复现**（`assets/reproduction/F08-missing-kind-before.txt`）：

- 真实服务进程 + 真实 HTTP + 真实存储 + 可计数模拟 Provider；
- 推荐要求 `application`，请求省略 `kind`；
- 服务端返回 **200**（期望 409），模型被调用并生成题目。

### 额外发现：复习会话创建令牌自失效（真实浏览器）

jsdom 用例只 mock `openSession`，不会改变 `currentSessionId`；真实浏览器中 `openSession` 会更新会话，触发 `useEffect([currentSessionId])` 对 `reviewTicketRef` 递增。会话创建复用了该令牌，于是 `openSession` 之后令牌不匹配，`finally` 不复位 `busy`，按钮永远显示「正在新建会话…」。

这是首次真实浏览器运行时暴露的问题（`assets/browser/failure.png` 记录了该状态）。修复方式是给会话创建一个独立的 `reviewLaunchTicketRef`，不改变 `reviewTicketRef` 对「生成/意图变化」的既有语义。

---

## 3. 已排除风险

| 风险 | 核查 | 结论 |
|---|---|---|
| R1 服务端行动门禁被削弱 | `validateRequest` 仍位于 replay 之后；R101/R108/R110、R2-403 通过 | 未削弱 |
| 正式复习资格语义被改动 | 未修改 `reviewability` / `reviewableState` / `intent:"review"` | 未改动 |
| 普通自主练习被题型门禁误伤 | 无 `learning_action` 的请求不进入新增分支；R2-405 通过 | 无回归 |
| 已验证题目重放被新门禁拒绝 | replay 在门禁之前；R110 / R314 通过 | 无回归 |
| 教学失败后无法重试 | 失败分支恢复行动地址与欢迎卡片；R2-302 / BR209 通过 | 已修复并验证 |
| 刷新/篡改 URL 伪造教学完成 | R2 起 URL 不再重建验证入口；R2-311、BR211、B18-refresh 通过 | 已修复 |
| 知识点名称与 `concept_id` 身份错配 | 现有契约允许用户确认名称（`name_available=false` 时）；前端在名称可信时发送档案名称；未发现「证据/身份写错」路径 | 属既有产品契约，本轮不改；证据归属始终由 `concept_id` 决定（见 §5） |

---

## 4. 实际修改范围

| 文件 | 修改 |
|---|---|
| `web/src/stores/chat-store.ts` | `send()` 返回 `ChatSendOutcome`（按 owner 计算的一次调用终态）；新增 `lastSendResult`；新增 `outcomeOf()` |
| `web/src/stores/learn-workbench-store.ts` | 只读 `epoch` getter（复用既有 `_epoch`，不新建状态机） |
| `web/src/react/pages/LearnPage.tsx` | send 前后身份/终态检查；失败恢复欢迎卡片与行动地址；移除 URL 对验证入口的重建 |
| `web/src/react/pages/PracticePage.tsx` | 会话创建参数化为 `ActionSessionLaunch`；复习使用 `reviewIntent` + `reviewLaunchTicketRef`；防双击；卸载失效复习启动令牌 |
| `src/server/routes/sessions.ts` | 推荐行动声明且推荐指定题型时，缺失 `kind` 返回 409 `learning_action_kind_required` |
| i18n | 新增 `actionIntent.teachingIncomplete` 中英文 |
| 测试 | `PracticePage.action-intent.test.tsx` +7 例；`LearnPage.action-intent.test.tsx` +6 例；`server.e51-r1-action-gate.test.ts` +2 例；6 个文件适配 `send` 新返回类型 |

---

## 5. 知识点名称边界（R2-409）的契约说明

- `concept_id` 是唯一身份：题目、检查点、证据、推荐均以它为准；
- `concept` 文本只是生成提示与展示标签；
- 当档案有可信名称（`name_available=true`）时，前端发送档案名称；
- 当档案没有可信名称时，E5.1 契约要求用户输入并勾选确认，服务端接受该确认名称（T06）；
- 因此「客户端把提示文本改成另一个主题」属于用户可确认的名称自由度，不会改变证据归属；未复现「推荐身份与实际证据错配」。

本轮不新增同义词归并、语义匹配或名称强制校验，避免破坏 T06 的既有确认流程。

---

## 6. 复现证据索引

| 问题 | 修复前 |
|---|---|
| F-05 | `assets/reproduction/F05-review-session-before.txt` |
| F-06 / F-07 | `assets/reproduction/F06-F07-teaching-terminal-before.txt` |
| F-06/F-07 夹具错误（保留，不当作缺陷证据） | `assets/reproduction/F06-F07-harness-error.txt` |
| F-08 | `assets/reproduction/F08-missing-kind-before.txt` |
| 真实浏览器令牌自失效 | `assets/browser/failure.png` |
