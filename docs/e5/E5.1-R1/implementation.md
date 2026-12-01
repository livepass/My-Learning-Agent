# E5.1-R1 实现说明

实施日期：2026-11-29
分支：`fix/e51-r1-action-execution-safety`
父提交：`3f694c389cb41f9198edfb8d7cee3a53602d3f71`

---

## 1. 实际修改范围

相对 E5.1 HEAD：`16 个文件修改 + 4 个新增源码/测试文件`，另有 `docs/e5/E5.1-R1/` 交付材料与对 `docs/e5/E5.1-acceptance.md` 的 R1 状态补充说明。

- 生产代码：`question-request.ts`、`question-service.ts`、`recommendations.ts`、`review-eligibility.ts`（新）、`server/routes/sessions.ts`、`web/src/api/learning.ts`、`web/src/utils/action-intent.ts`、`PracticePage.tsx`、`LearnPage.tsx`、`PracticeActionPrep.tsx`、`LearningActionSummary.tsx`、`shell.css`、i18n 中英文文案。
- 测试代码：`server.e51-r1-action-gate.test.ts`（新）、`server.e51-r1-review-gate.test.ts`（新）、`PracticePage.action-execution.test.tsx`（新）、`question-request.test.ts`、`PracticePage.action-intent.test.tsx`、`LearnPage.action-intent.test.tsx`。
- 文档与资产：`docs/e5/E5.1-R1/*.md`、`docs/e5/E5.1-R1/assets/`。

未改动：推荐规则优先级、L1 掌握度公式、状态阈值、稳定性/可提取性算法、证据权重、评分语义、B2 状态机、证据幂等与画像投影、课程生命周期、学习计划算法、E4.9i 档案展示、草稿/目标编辑保护、全局 AppShell 布局、用户真实学习数据、模型配置与密钥。

---

## 2. R1-01 推荐练习执行前重新校验

### 2.1 前端（确认后、出题前）

`PracticePage.tsx` 的 `startActionPractice()` 不再直接使用此前加载的 `actionData`：

1. 用户点击时固定本次行动身份（action / reason_code / concept_id / course_id / session_id / checkpoint revision / 确认的知识点名称）。
2. `getLearningActionContext()` 重新读取服务端权威上下文。
3. 用 `expectedAction` 比对最新建议：行动类型、原因、知识点、课程、题型中任何身份字段变化即拒绝，展示最新建议并要求重新确认；不自动替用户执行新行动。
4. 若推荐仍成立但证据数量、描述等非身份字段变化，使用最新有效上下文（不因证据数量变化无条件判定失效）。
5. 校验接口失败 / 画像不可读：不继续出题，展示错误。

`LearnPage.tsx` 的「开始针对性教学」点击时同样重新调用 `getLearningActionContext()`，避免教学行动在确认页停留期间失效仍被启动。

### 2.2 服务端（出题边界，F-01 的完整闭环）

仅在前端重读不足以宣称安全：普通出题接口原本无法区分「推荐出题」与「普通出题」。R1 采用最小兼容方式：

- `QuestionGenerationRequest` 新增**可选** `learning_action?: LearningActionIntent`；
- `objectOf` 白名单加入 `"learning_action"`，`requestFingerprint` 把它纳入指纹；
- `parseQuestionRequest()` 调用 `parseLearningActionIntent()` 严格解析，并拒绝：`learn` 行动直接出题、`intent:"review"` 与行动声明混用、`review` 作为练习行动、`concept_id` 与出题知识点不一致、action/reason 组合不匹配；
- 推荐练习请求携带 `learning_action`，验证练习与普通自主练习**不携带**；
- `sessions.ts` 的 `validateRequest` 在出题边界调用 `resolveLearningAction()` 重算推荐，并用 `actionSessionCourseMatches()` 校验课程、比对 `suggested_kind`。

失败返回 `409`（`learning_action_invalid` / `learning_action_course_mismatch` / `learning_action_kind_mismatch`）；画像读取失败返回 `503`（`learner_unavailable`）。客户端字段错误仍由解析层返回 `400`，语义区分明确。

### 2.3 为什么这样设计

- 复用 `resolveLearningAction()`，不建立第二套推荐规则（任务 §5.2）。
- 声明是可选字段，历史普通练习请求与无声明请求保持兼容，没有推荐 ≠ 禁止自主练习。
- 门禁位于 `generateAndCommitQuestion()` 的 **replay 之后、模型调用与 commit 之前**：已成功生成题目的同请求重放直接返回原题，不会因为推荐后来变化被错误拒绝（R110 / R314）。

---

## 3. R1-02 行动执行身份快照与异步边界

`PracticePage.tsx` 复用正式复习已有的 `reviewTicketRef` / `reviewScopeProblem()` / `reviewRevisionProblem()` 设计范式，为推荐行动建立单一执行快照：

| 机制 | 作用 |
|---|---|
| `actionTicketRef` | 单调递增的请求令牌；取消、卸载、新行动都会使旧令牌失效 |
| `actionIntentRef` | 始终指向当前页面真实意图，用于检测会话/课程/知识点切换 |
| `effectiveActionContext` / `actionContextOverride` | 点击时重读得到的有效上下文，不被后续页面状态覆盖 |
| `scopeProblem()` | 检查令牌、取消状态、会话变化、课程变化、知识点变化 |
| `revisionProblem()` | 检查 B2 checkpoint revision 是否被其他操作推进 |
| 卸载清理 | 组件卸载时递增令牌，使迟到响应无法写回 |

异步边界检查点：`重新读取行动上下文之后 → 初始化学习记录之后 → 创建/打开课程会话之后 → 实际出题之前 → 出题结果返回之后`。每个 `await` 后都调用 `scopeProblem()` / `revisionProblem()`，只有令牌仍有效时才更新 UI。

实际出题显式固定会话：

```ts
await learningStore.generate(input, { sessionId });
```

课程会话创建期间离开页面或改选课程，迟到响应不会抢占新课程；**已经合法创建的会话保留**，取消操作不删除可能已产生合法记录的会话（任务 §6.4）。

取消语义区分：

1. 业务请求未发出：不发请求；
2. 请求已发出未返回：迟到结果不污染当前页面（只丢弃 UI 更新，不伪造服务端未执行）；
3. 服务端已合法完成：保留真实记录，不做远程回滚。

---

## 4. R1-03 正式复习服务端资格门禁

- 新建 `src/learning/review-eligibility.ts`，导出 `traceableEvidenceCount()`、`reviewDueAtMs()`、`reviewableState()`。`recommendations.ts` 的 `review_due` 候选判定改为调用 `reviewableState(state, asOf)`，保证推荐层与执行层同源。
- `sessions.ts` 增加 lazy `gateProfile()`：一次画像读取同时供身份检查、复习资格门禁、行动门禁使用；普通请求不额外付读取成本。
- `validateRequest` 对 `intent:"review"` 使用 `reviewableState(state, Date.now())`；不满足返回 `409 review_not_eligible`，文案明确告知资格不成立并提供改为普通练习的入口，**不自动降级、不调用模型**。
- 前端 `PracticePage.tsx` 展示服务端拒绝文案，不把失败显示为成功；`web/src/utils/review-eligibility.ts` 的 E4.9i 展示语义未改。

边界保持：

- 推荐与资格独立：主推荐为 `active_misconception`、`also_matches` 含 `review_due` 时仍允许复习（R309）。
- 普通练习不受门禁影响（R313）。
- 已生成复习题的幂等重放、继续作答、评分与证据记录不受新门禁追溯影响（R314 / R315）；不修改旧题的 `review` 标记。

---

## 5. R1-04 教学到验证练习的最小衔接

- `web/src/utils/action-intent.ts` 新增 `"verification"` 行动类型。它是**教学之后的显式后续行动标识**，不是推荐规则、不出现在服务端 `reason_code`，也不作为 `learning_action` 声明发送。
- `LearnPage.tsx`：教学轮启动后出现 `VerificationOffer`（保留 courseId / conceptId / conceptName / reasonCode / 会话约束），提供「进行验证练习」按钮；`verificationFromLocation()` 支持刷新/前进后退恢复入口；`visibleVerificationOffer` 在切换会话或课程时隐藏旧意图；普通 AI 教学不展示该入口。
- 点击后 `navigate("practice", { actionIntent: { action: "verification", ... } })`，进入既有确认页，**不自动生成题目**。
- `PracticeActionPrep.tsx` / `LearningActionSummary.tsx` 支持 `verification`，展示方法标签与误区，按钮为 `startVerification`。
- 验证练习生成时：`expectedAction` 按 `learn` 校验原教学行动仍成立；题型固定为 `application`（检验误区而非重复讲解）；请求中知识点与原教学一致；**不携带 `learning_action`**，因此走普通出题与正式证据流程，不伪造 `fragile_evidence`，不把误区状态强改为 `fragile`。
- 完成验证练习后沿用既有评分 → 正式证据 → 知识状态 → 建议刷新路径；`assets/state-before-after/g3-e51-state.json` 与浏览器 B09 记录证据写入后的建议变化。

误区修复真实性：本轮**未**修改 `applyEvidenceToLinkedMisconception()` / `evidence-adapter.ts` / `state-engine.ts` / `learner-tools.ts`。正式练习证据目前无法携带合法 `misconception_id`，因此一次正确作答不会自动解除误区；该限制已登记在 `source-audit.md` §6 与 `acceptance.md` 已知限制，不新建无依据的解除规则。

### 5.1 布局与回归修复

验证提示条最初使用 `mla-today-alert` 样式，在真实浏览器里挤压了聊天区。R1 新增 `.mla-learn-verification` 语义样式（紧凑、独立一行、移动端纵向堆叠）。

收尾阶段发现该新增样式以**独立 `@media (max-width: 900px)` 块**写在文件前部，成为全仓第一个 900px 媒体块，导致 `shell.css.test.ts` 中「取第一个 900px 块断言 `.mla-learn { overflow-y: auto }`」的既有回归测试被截断而失败。修复方式是**把移动端规则并入原有的第一个 900px 媒体块**（与 `.mla-learn` 同块），不删除测试、不放宽断言、不新增跳过条件；响应式效果不变，定向测试 18/18 通过。

---

## 6. 请求幂等与历史兼容

| 契约 | 处理 |
|---|---|
| `objectOf` 白名单 | 加入 `"learning_action"`，未声明的历史请求不受影响 |
| `requestFingerprint` | 有声明时纳入指纹；`question-request.test.ts` 用「历史请求 byte-identical」断言保证无声明请求指纹不变 |
| 解析严格性 | 未知字段仍报错（不静默忽略）；`learning_action` 内 action/reason 组合仍由 `parseLearningActionIntent()` 校验 |
| replay 顺序 | `validateRequest` 在 replay 之后，已提交请求永远返回自己的题目 |
| 题目身份与检查点 | `expected_revision` / `sessionId` 语义不变，门禁不改写它们 |
| 普通自主练习 | 无声明请求完全绕开新门禁，仍允许自行选择合法知识点和题型 |

---

## 7. 未采用的方案及原因

| 未采用方案 | 原因 |
|---|---|
| 在前端新建推荐有效性判定规则 | 会产生第二套推荐规则，且无法约束直接 HTTP 请求 |
| 新建持久化行动表 / 服务端行动状态机 | 任务 §6.2 明确不要求新增持久化数据表；用内存快照 + 令牌即可满足确定性保护 |
| 在 replay 之前做门禁 | 会破坏已成功生成题目的幂等恢复（任务 §5.4 / §7.8 明令禁止） |
| 把 `review` 主推荐作为复习资格条件 | 会把推荐优先级与资格混为一谈，误拒 `active_misconception` 主推荐 + `review_due` also_matches 的合法复习 |
| 被拒复习自动降级为普通练习并调用模型 | 违反任务 §7.7，且会用普通练习伪造复习完成 |
| 验证练习伪造 `fragile_evidence` 或修改误区状态 | 违反任务 §8.4 / §8.6，且会污染正式证据语义 |
| 修改 L1 证据适配器以携带 `misconception_id` | 属于重大证据结构变更，超出本轮范围；登记为后续独立研发事项 |
| 通过删除 / 放宽 `shell.css.test.ts` 断言来「通过」回归 | 违反任务 §H4；改为合并 CSS 媒体块解决真实的结构冲突 |

---

## 8. 冻结边界的修改必要性说明

| 允许的扩展 | 为什么需要 | 为什么现有机制不足 | 历史兼容 | 语义不变保证 |
|---|---|---|---|---|
| `QuestionGenerationRequest.learning_action` | 出题边界必须能区分推荐出题与普通出题 | 原请求只有 `intent` 来源标记，无行动身份 | 可选字段 + 指纹兼容断言 | 不改题型、题目身份、检查点语义 |
| `QuestionServiceDeps.validateRequest` | 在 replay 之后、模型之前做权威门禁 | 前端重读不能约束直接 HTTP | 未注入时行为完全不变 | 只返回 409/503，不改写已生成题目 |
| `review-eligibility.ts` 提取 | 服务端需要权威资格判定 | 资格逻辑原先内嵌在推荐层 `candidateFor()` | 推荐层改为调用同一函数 | 规则逐条同源，未加新条件 |
| `actionTicketRef` 等执行快照 | 异步边界保护 | 原 `startActionPractice()` 无令牌与会话固定 | 复用既有 review 范式，不新建平行实现 | 不改取消后服务端记录 |
| `"verification"` 行动类型 | 保留教学→验证的原目标 | 原跳转机制缺少后续行动标识 | 只影响带该参数的 URL | 不是推荐规则、不改 reason_code |
