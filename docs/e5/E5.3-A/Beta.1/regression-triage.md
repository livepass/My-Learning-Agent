# Beta.1 Stage A1 · 50 个基线失败文件分诊与修复记录

基线提交：`ca5d6ea`（分支 `prep/e53-a-host-learnspace`）。
基线全量测试（现有 `node_modules`，尚未按新锁文件执行 `npm ci`）：`50 failed | 247 passed (297)` 文件，`233 failed | 3455 passed | 5 skipped (3693)` 用例，耗时 740.57s。

绝大多数失败源于 `7e01ac8` / `d49f798` 引入但当时仅做源码审阅、未跑测试的新契约（课程归属、显式模型知识授权、已封存材料版本指纹、严格引文与任务引用校验）。核查过程中共定位并修复 **3 处真实产品回归**，未放宽任何新契约，未删除或跳过任何既有测试。

## 真实产品修复（单独提交）

| # | 文件 | 缺陷 | 修复 |
| --- | --- | --- | --- |
| 1 | `apps/learning-agent/src/learning/question-service.ts` | 新增的模型调用前 `sessionWritable()` 检查返回 `false` 时，错误码误报为 `409 course_changed` 而非 `409 session_archived`。 | 拆分归档检查与课程变更检查：`!await deps.sessionWritable()` 明确返回 `409 session_archived`；`!sessionExists` / `!courseStillCurrent` 返回 `409 course_changed`。在 `question-service.test.ts` 中恢复锁内拒绝覆盖并新增“模型前已归档返回 `session_archived` 且零调用”用例。 |
| 2 | `apps/learning-agent/src/memory/l2/verified-passage.ts` | `sealedSource(entry)` 直接读取 `entry.source.origin`，历史 `manifest.jsonl` 条目缺失 `source` 或非字符串 `rawPath` 时在 `GET /api/courses/:id/sources` 抛出 `TypeError`，破坏历史资料可读性。 | 改为 `entry.source?.origin === "user_upload"` 与 `typeof entry.rawPath === "string"`，历史缺字段条目安全视为未封存（`sealed: false`），不抛异常。 |
| 3 | `apps/learning-agent/src/server/routes/chat.ts` | `allowGeneralChat` 在入口处同时做字段校验和课程状态查询，跑在 `sessionLifecycle.status` 与 `refusesChatWrite` 之前，把 `404 Session not found`、`409 session_deleting`、`session_archived`、`course_required`、`course_paused`、`course_archived`、`course_completed` 和 `503 course_unavailable` 全部吞成笼统的 `409 course_changed`。 | 拆为入口 `requireGeneralChatFields`（严格校验 `knowledge_mode === "model_knowledge"`、非空 `course_id`、`sessionId` 及键白名单，缺失仍返回 `400 knowledge_mode_required`）与 `refusesChatWrite` 之后的 `verifyChatCourseMatch`（跨课/状态不符仍返回 `409 course_changed`）。 |

## 全部 50 个基线失败文件分诊

| # | 文件 | 基线失败数 | 根因类别 | 处理方式 |
| --- | --- | --- | --- | --- |
| 1 | `apps/learning-agent/src/learning/diagnostic-assessment.test.ts` | 19 | 出题需 `deps.courseId` | fixture 契约更新 |
| 2 | `apps/learning-agent/web/src/stores/chat-store.test.ts` | 18 | `chatStore.send` 新增第 7 参数 `modelCourseId` | fixture 契约更新 |
| 3 | `apps/learning-agent/src/learning/diagnostic-persistence.test.ts` | 16 | 出题需 `deps.courseId` | fixture 契约更新 |
| 4 | `apps/learning-agent/src/learning/diagnostic-recovery.test.ts` | 16 | 出题需 `deps.courseId` | fixture 契约更新 |
| 5 | `apps/learning-agent/web/src/react/pages/LearnPage.action-intent.test.tsx` | 14 | 推荐教学前需显式开启 `materials.useAI` 开关 | fixture 契约更新（并验证未开启前零调用） |
| 6 | `apps/learning-agent/src/e52-b1f-specialized.test.ts` | 9 | `/api/chat/stream` 需 `course_id` + `knowledge_mode` | fixture 契约更新 |
| 7 | `apps/learning-agent/src/server.e52-b1-verification.test.ts` | 9 | `/api/chat/stream` 需 `course_id` + `knowledge_mode` | fixture 契约更新 |
| 8 | `apps/learning-agent/src/server.session-branch.test.ts` | 9 | `/api/chat*` 需 `course_id` + `knowledge_mode` | fixture 契约更新 |
| 9 | `apps/learning-agent/web/src/react/pages/LearnPage.workbench.test.tsx` | 9 | 默认进入 `CourseExcerpts` 仅教材模式；`chatStore.send` 7 参数 | fixture 契约更新 |
| 10 | `apps/learning-agent/src/learning/diagnostic-snapshot.test.ts` | 7 | 出题需 `deps.courseId` | fixture 契约更新 |
| 11 | `apps/learning-agent/src/server.course-plans-r1.test.ts` | 7 | 计划目标需匹配原文、provider mock 解析 JSON `unit_id`、篡改 manifest 被拒 | fixture 契约更新（另保留篡改拒答断言） |
| 12 | `apps/learning-agent/src/server.course-plans.test.ts` | 7 | 计划目标需匹配原文、provider mock 解析 JSON `unit_id`、`material_note` 文案更新 | fixture 契约更新 |
| 13 | `apps/learning-agent/src/server.session-delete-audit.test.ts` | 7 | `/api/chat*` 需 `course_id` + `knowledge_mode`；缺字段拒绝 | fixture 契约更新（缺 `sessionId` 断言 `400 knowledge_mode_required` 且无副作用） |
| 14 | `apps/learning-agent/src/server.e48-workbench.test.ts` | 6 | 守卫顺序回归 + `/api/chat*` 需新字段 | **产品修复 #3** + fixture 契约更新 |
| 15 | `apps/learning-agent/src/server.learning-answer.test.ts` | 6 | 出题会话需绑定课程 | fixture 契约更新 |
| 16 | `apps/learning-agent/web/src/react/LearningWorkspace.test.tsx` | 6 | 默认进入 `CourseExcerpts` 仅教材模式；`chatStore.send` 7 参数 | fixture 契约更新 |
| 17 | `apps/learning-agent/src/server.e52-b2b2-e2e.test.ts` | 5 | `/api/chat/stream` 需 `course_id` + `knowledge_mode` | fixture 契约更新 |
| 18 | `apps/learning-agent/src/courses/course-store.plan.test.ts` | 4 | 教材计划草稿需已绑定来源及 `sourceRefs` | fixture 契约更新 |
| 19 | `apps/learning-agent/src/courses/plan-generator.test.ts` | 4 | 连续关键词目标覆盖、JSON prompt 格式与拒答错误文案 | fixture 契约更新 |
| 20 | `apps/learning-agent/src/server.model-config.test.ts` | 4 | `/api/chat*` 需 `course_id` + `knowledge_mode` | fixture 契约更新（B01 恢复 `409 model_not_configured` 且零调用） |
| 21 | `apps/learning-agent/src/learning/diagnosis-decoupling.test.ts` | 3 | 出题需 `deps.courseId` | fixture 契约更新 |
| 22 | `apps/learning-agent/src/learning/question-service.test.ts` | 3 | 预检归档错误码 + 锁顺序 | **产品修复 #1** + 恢复锁内拒绝测试并新增预检归档零调用测试 |
| 23 | `apps/learning-agent/src/server.e51-action-loop.test.ts` | 3 | `/api/chat*` 需新字段；缺会话由入口 `400 knowledge_mode_required` 拦截 | fixture 契约更新 |
| 24 | `apps/learning-agent/src/server.g11-archive-commit.test.ts` | 3 | 出题会话需绑定课程（未绑定导致立即 409、provider 未挂起） | fixture 契约更新 |
| 25 | `apps/learning-agent/src/server.learning-generate.test.ts` | 3 | 出题会话需绑定课程 | fixture 契约更新 |
| 26 | `apps/learning-agent/src/server/routes/session-delete-races.test.ts` | 3 | 守卫顺序回归 + 缺 `sessionId` 不再回退运行时会话 | **产品修复 #3** + fixture 契约更新 |
| 27 | `apps/learning-agent/web/src/react/LearningWorkspace.e1.test.tsx` | 3 | `chatStore.send` 7 参数断言 | fixture 契约更新 |
| 28 | `apps/learning-agent/web/src/react/pages/LearnPage.course-bar.test.tsx` | 3 | 默认进入 `CourseExcerpts` 仅教材模式；`chatStore.send` 7 参数 | fixture 契约更新 |
| 29 | `apps/learning-agent/src/courses/course-store.integrity.test.ts` | 2 | 教材计划草稿需已绑定来源及 `sourceRefs`（另记录：`course-store.ts:1732` 抛出 `COURSE_INVALID` 而非 `COURSE_CONFLICT`，待路由需要区分时再调整） | fixture 契约更新 |
| 30 | `apps/learning-agent/src/server.learning-http.test.ts` | 2 | `/api/chat` 需 `course_id` + `knowledge_mode` | fixture 契约更新 |
| 31 | `apps/learning-agent/web/src/react/LearningWorkspace.model-config.test.tsx` | 2 | `chatStore.send` 7 参数断言 | fixture 契约更新 |
| 32 | `apps/learning-agent/web/src/react/pages/LearnPage.welcome.test.tsx` | 2 | 默认进入 `CourseExcerpts` 仅教材模式；`chatStore.send` 7 参数 | fixture 契约更新 |
| 33 | `apps/learning-agent/web/src/react/pages/PracticePage.test.tsx` | 2 | `allowModelFallback` 默认改为 `false` | fixture 契约更新（显式勾选或断言默认 `false`） |
| 34 | `apps/learning-agent/web/src/react/profile/KnowledgeFilter.page.test.tsx` | 2 | `0cd01d0` 在概念名与域之间渲染了课程归属徽章，旧 `visibleNames()` 切片失效 | fixture 契约更新 |
| 35 | `apps/learning-agent/src/learning/knowledge-lookup.test.ts` | 1 | 范围检索需完整已封存分片（LF 换行、无多余空行） | fixture 契约更新 |
| 36 | `apps/learning-agent/src/server.course-archive.test.ts` | 1 | 守卫顺序回归 + `/api/chat*` 需新字段 | **产品修复 #3** + fixture 契约更新 |
| 37 | `apps/learning-agent/src/server.course-sources.test.ts` | 1 | 重复上传需文件名/题名/类型/字节均相同才去重 | fixture 契约更新 |
| 38 | `apps/learning-agent/src/server.courses.test.ts` | 1 | 历史清单缺 `source` 时 `sealedSource` 抛空指针 | **产品修复 #2** |
| 39 | `apps/learning-agent/src/server.e48d-course-delete.test.ts` | 1 | 历史清单缺 `source` 时 `sealedSource` 抛空指针 | **产品修复 #2** |
| 40 | `apps/learning-agent/src/server.e52-b2b1r1-http.test.ts` | 1 | `/api/chat/stream` 需 `course_id` + `knowledge_mode` | fixture 契约更新 |
| 41 | `apps/learning-agent/src/server.e52-b3p2-r1-review-verification.test.ts` | 1 | `/api/chat/stream` 需 `course_id` + `knowledge_mode` | fixture 契约更新 |
| 42 | `apps/learning-agent/src/server.g11-commit-boundary.test.ts` | 1 | P03 `sessionWritable` 首次调用在模型前预检抛出异常，改为第 2 次（锁内）抛出 | fixture 契约更新 |
| 43 | `apps/learning-agent/src/server.learning-continuation.test.ts` | 1 | 出题会话需绑定课程 | fixture 契约更新 |
| 44 | `apps/learning-agent/src/server.learning.test.ts` | 1 | `/api/chat` 需 `course_id` + `knowledge_mode` | fixture 契约更新 |
| 45 | `apps/learning-agent/src/server.recommendations.test.ts` | 1 | 出题会话需绑定课程 | fixture 契约更新 |
| 46 | `apps/learning-agent/src/server.review-loop.test.ts` | 1 | 出题会话需绑定课程 | fixture 契约更新 |
| 47 | `apps/learning-agent/src/server.session-archive.test.ts` | 1 | 空白未归类会话保持不绑定，另建 `createBoundSession` 供归档读写用例 | fixture 契约更新 |
| 48 | `apps/learning-agent/web/src/react/MarkdownArtifact.test.tsx` | 1 | 并发负载下 Mermaid 测试 20s 超时 | 独立重跑 25/25 通过（非产品缺陷） |
| 49 | `apps/learning-agent/web/src/react/pages/CourseDetailPage.test.tsx` | 1 | 计划对话框仅认 `sealed: true` 资料 | fixture 契约更新 |
| 50 | `apps/learning-agent/web/src/react/pages/LearnPage.test.tsx` | 1 | 默认进入 `CourseExcerpts` 仅教材模式 | fixture 契约更新 |

## Stage A4 最终验证结果（基于现有 `node_modules`，`npm ci` 前）

- 后端类型检查：`node node_modules/typescript/bin/tsc --noEmit -p apps/learning-agent/tsconfig.json` → `tsc_exit=0`
- 构建：`npm.cmd run build` → `build_exit=0`（前端 `built in 1m 14s`）
- 全量测试：`node node_modules/vitest/vitest.mjs run --maxWorkers=4 --reporter=dot`（耗时 639.79s）→ `296 passed | 2 failed (298)` 文件，`3696 passed | 4 failed | 4 skipped (3704)` 用例（基线为 `50 failed | 247 passed (297)` 文件、`233 failed | 3455 passed | 5 skipped`）。
- 上述 4 个并发负载时序失败（`LearnPage.action-intent.test.tsx:340,514,580` 与 `LearnPage.workbench.test.tsx:200`）随后独立重跑：`2 passed (2)` 文件、`33 passed (33)` 用例，耗时 5.81s，**0 持续失败**。已如实分别记录全量与重跑计数，未拼接冒充单次全绿。
