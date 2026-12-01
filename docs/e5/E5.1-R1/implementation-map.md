# E5.1-R1 实现映射表

基准：`3f694c389cb41f9198edfb8d7cee3a53602d3f71`（E5.1 HEAD）
分类：**生产** = 运行时代码；**测试** = 测试代码；**文档** = 交付材料；**资产** = 证据文件。

---

## 1. 生产代码

| 文件 | 修改内容 | 修改原因 | 对应问题 | 对应测试 |
|---|---|---|---|---|
| `apps/learning-agent/src/learning/review-eligibility.ts` **（新增）** | 提取 `traceableEvidenceCount()` / `reviewDueAtMs()` / `reviewableState()`，注释说明状态标签不参与资格 | 服务端出题边界需要权威资格规则，且不得复制第三套规则 | F-03 / G08 | `server.e51-r1-review-gate.test.ts` R301–R309 |
| `apps/learning-agent/src/learning/recommendations.ts` | `candidateFor()` 的 `review_due` 判定改为调用 `reviewableState(state, asOf)` | 推荐层与执行层共用同一资格规则，保证语义不变 | F-03 / G08 | 既有 `recommendations.test.ts` + 全量回归 |
| `apps/learning-agent/src/learning/question-request.ts` | `QuestionGenerationRequest` 新增可选 `learning_action`；`objectOf` 白名单、`requestFingerprint` 纳入该字段；`parseQuestionRequest()` 严格解析并拒绝 learn/review/概念不匹配/action+reason 不匹配 | 让普通出题接口能区分推荐出题，同时保持历史请求兼容 | F-01 / R108 / R110 / G09 | `question-request.test.ts` 的 `E5.1-R1 learning action declaration`（4 例） |
| `apps/learning-agent/src/learning/question-service.ts` | `QuestionServiceDeps.validateRequest?` + `QuestionRequestGate` 类型；在 replay 之后、模型调用之前执行门禁 | 门禁必须在幂等恢复之后、任何副作用之前；未注入时行为不变 | F-01 / F-03 / G04 / G09 | `server.e51-r1-action-gate.test.ts`、`server.e51-r1-review-gate.test.ts` |
| `apps/learning-agent/src/server/routes/sessions.ts` | lazy `gateProfile()`；`validateRequest` 对 `intent:"review"` 用 `reviewableState`，对 `learning_action` 用 `resolveLearningAction()` + `actionSessionCourseMatches()` + `suggested_kind` 比对；失败 409/503 | 在真实出题 HTTP 边界执行权威校验，阻止客户端参数绕过 | F-01 / F-03 / G04 / G07 | `server.e51-r1-action-gate.test.ts`（5 例）、`server.e51-r1-review-gate.test.ts`（9 例） |
| `apps/learning-agent/web/src/api/learning.ts` | `GenerateQuestionInput` 增加 `learning_action?` | 前端把结构化行动声明传到出题接口 | F-01 | `PracticePage.action-intent.test.tsx` |
| `apps/learning-agent/web/src/utils/action-intent.ts` | 新增 `"verification"` 行动类型并加入 `ACTIONS`；注释明确它不是推荐规则 | 教学到验证练习需要最小来源标识，且不能伪造推荐类型 | F-04 / R401 | `PracticePage.action-intent.test.tsx`、`LearnPage.action-intent.test.tsx` |
| `apps/learning-agent/web/src/react/pages/PracticePage.tsx` | `actionContextOverride` / `effectiveActionContext` / `actionTicketRef` / `actionIntentRef`；点击时 `getLearningActionContext()` 重读；`startActionPractice()` 固定 sessionId、revision、concept/course/action/reason；每个 await 后 `scopeProblem()` / `revisionProblem()`；生成时显式 `{ sessionId }`；推荐练习携带 `learning_action`、验证练习不携带；卸载失效令牌；复习入口加载课程列表 | 修复执行前未重校验、异步会话身份未固定、迟到响应污染 | F-01 / F-02 / R101–R212 | `PracticePage.action-execution.test.tsx`（6 例）、`PracticePage.action-intent.test.tsx`（12 例） |
| `apps/learning-agent/web/src/react/pages/LearnPage.tsx` | `VerificationOffer` / `verificationFromLocation()` / `visibleVerificationOffer` / `openVerificationPractice()`；教学点击时重校验；刷新/Back 恢复入口；切换会话或课程不沿用旧行动 | 补齐教学到验证练习的最小衔接并保护用户操作 | F-04 / R401–R412 | `LearnPage.action-intent.test.tsx`（10 例） |
| `apps/learning-agent/web/src/react/pages/practice/PracticeActionPrep.tsx` | 支持 `verification`，展示方法标签、误区、`startVerification` | 验证练习确认页需保留并展示原教学目标 | F-04 | `PracticePage.action-intent.test.tsx` verification 用例 |
| `apps/learning-agent/web/src/react/learning/LearningActionSummary.tsx` | 支持 `verification` 展示 | 摘要组件需正确呈现验证行动 | F-04 | 同上 |
| `apps/learning-agent/web/src/react/shell/shell.css` | 新增 `.mla-learn-verification` 紧凑条样式；移动端规则并入**原有的**第一个 `@media (max-width: 900px)` 块 | 避免提示条挤压聊天区；避免新增媒体块截断既有 CSS 回归测试的选择器 | F-04 / G18 | `shell.css.test.ts`（18 例，定向 18/18）+ 浏览器 B19/B20 |
| `apps/learning-agent/web/src/i18n/locales/zh-CN.json`、`en.json` | 新增 `actionCancelled` / `actionChanged` / `sessionChanged` / `checkpointMoved` / `verificationMethod` / `startVerification` / `verificationOfferTitle|Body|Action` 等中英文键 | 新错误反馈与验证入口的双语文案 | F-01 / F-02 / F-04 | i18n 相关回归 + 浏览器 B21 |

## 2. 测试代码

| 文件 | 修改内容 | 修改原因 | 对应问题 | 对应场景 |
|---|---|---|---|---|
| `apps/learning-agent/src/server.e51-r1-review-gate.test.ts` **（新增）** | 真实服务进程 + 真实 HTTP + 真实存储 + 可计数模拟模型，9 个用例 | 先复现 F-03 资格绕过，再作为修复后门禁验收 | F-03 | R301–R310、R312–R314 |
| `apps/learning-agent/src/server.e51-r1-action-gate.test.ts` **（新增）** | 5 个 HTTP 用例，含行动声明、stale、跨课程、普通练习、幂等重放 | 验证出题边界的服务端行动门禁 | F-01 | R101、R108–R110、跨课程行动 |
| `apps/learning-agent/web/src/react/pages/PracticePage.action-execution.test.tsx` **（新增）** | deferred promise 确定性控制 6 个用例 | 复现并验证 F-01/F-02 异步身份保护 | F-01 / F-02 | R103、R104、R201–R203、R207、R205 |
| `apps/learning-agent/src/learning/question-request.test.ts` | 新增 `E5.1-R1 learning action declaration` describe（4 例） | 验证指纹兼容、历史请求 byte-identical、严格解析 | F-01 / G09 | R108、R110 |
| `apps/learning-agent/web/src/react/pages/PracticePage.action-intent.test.tsx` | 新增 2 例（验证练习保留目标、服务端复习拒绝文案），加上既有取消/双击/未完成练习/跨课程等用例共 12 例 | 覆盖 R1 前端验收 | F-01 / F-03 / F-04 | R204、R208、R401、R403、R404、R406 |
| `apps/learning-agent/web/src/react/pages/LearnPage.action-intent.test.tsx` | 新增 4 例（验证入口、普通教学不展示、切换会话消失、点击时 stale 拒绝），共 10 例 | 覆盖教学衔接与用户操作保护 | F-04 | R401、R405、R411、R412 |

## 3. 文档与资产

| 文件 | 修改内容 | 修改原因 | 对应问题 |
|---|---|---|---|
| `docs/e5/E5.1-R1/source-audit.md` **（新增）** | 基准冻结、远程 main 变化审查、F-01–F-04 复现与排除风险、资格现状、复用方案 | 任务 §十三.1 | A1–A4 |
| `docs/e5/E5.1-R1/implementation.md` **（新增）** | 修改范围、四类修复设计、幂等兼容、未采用方案、冻结边界说明 | 任务 §十三.2 | R1-01–R1-04 |
| `docs/e5/E5.1-R1/implementation-map.md` **（新增）** | 本表 | 任务 §十三.3 | 全量 |
| `docs/e5/E5.1-R1/acceptance.md` **（新增）** | F 结论、R101–R412、T 更新、全量/TS/构建/浏览器/模型、已知限制、G01–G20 | 任务 §十三.4 | 全量 |
| `docs/e5/E5.1-R1/browser-validation.md` **（新增）** | 浏览器环境、B01–B24 映射、截图与日志引用、未执行项 | 任务 §十三.5 | R1-05 |
| `docs/e5/E5.1-R1/learning-validation.md` **（新增）** | 推荐驱动教学、验证练习、证据与建议变化、跨课程复习、真实模型边界 | 任务 §十三.6 | R1-06 |
| `docs/e5/E5.1-acceptance.md` | 仅追加「R1 状态说明」小节与链接，保留原 E5.1 全部结论与原始失败日志 | 任务 §十三.8 | 交付追溯 |
| `docs/e5/E5.1-R1/assets/**` | 基线、复现、定向、全量、构建、浏览器、HTTP、模型、状态前后证据 | 任务 §十三.7 | G20 |

---

## 4. 未修改的关键文件（冻结边界佐证）

`courses/daily-plan.ts`、`memory/learner/state-engine.ts`、`learning/evidence-adapter.ts`、`learning/answer-service.ts`、`learning/learner-tools.ts`、`web/src/utils/review-eligibility.ts`（前端展示）、`apps/learning-agent/web/src/react/shell/AppShell.tsx` 及全局布局、用户 `runtime/config/config.json` 与真实学习数据目录均未改动。
