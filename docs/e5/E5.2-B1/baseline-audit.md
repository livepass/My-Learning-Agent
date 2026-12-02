# E5.2-B1：现有业务链路审查

审查对象：`origin/main` @ `6ee663d1`（tree `0c900f53`），只读代码，未改动。

## 1. 实际链路表

| 环节 | 生产文件 | 数据结构 | 权威数据来源 | 修复前是否携带误区目标 |
| --- | --- | --- | --- | --- |
| 误区选择 | `memory/learner/auto-profile.ts`（候选事件→记录）、`learning/action-context.ts`（列出活跃误区） | `Misconception`、`LearningActionMisconception` | L1 投影（事件账本） | 否（只列出描述，不指定目标） |
| 教学入口 | `learning/action-context.ts` `resolveLearningAction` + `formatActionContextForModel`；`server/routes/learner.ts` `POST /api/learner/action-context` | `LearningActionIntent` → `LearningActionResolution` | 服务端重算推荐规则 + 课程存储 + L1 画像 | 否（模型只看到活跃误区列表） |
| 验证邀请 | 前端 `LearnPage.tsx` 的 `VerificationOffer`（仅 UI 状态） | `{conceptId, courseId, reasonCode, sessionId}` | 前端 | 否 |
| 验证请求 | `server/routes/sessions.ts` `POST /api/sessions/:id/learning/questions/generate`；`learning/question-request.ts` | `QuestionGenerationRequest` | 会话绑定（课程/概念）+ 服务端门禁 | 否 |
| 题目生成 | `learning/question-service.ts` `generateAndCommitQuestion` → `learning/question-generator.ts` | `GeneratedQuestion` → `LearningQuestion` | 模型 + 服务端知识选择 | 否（模型看不到具体误区，`GeneratedQuestion` 无目标字段） |
| 题目持久化 | `learning/record-store.ts` `commitQuestion`（每会话 JSON，单写者） | `LearningSessionRecord` | 服务端 | 否（无目标字段） |
| 正式作答 | `learning/answer-service.ts`；`learning/contracts.ts` `parseAttemptSubmission` | `LearningAttemptSubmission` | 客户端提交答案，服务端重建身份 | 否（提交体无目标字段，附加字段会被拒） |

## 2. 字段归属（修复前）

| 字段 | 来源 |
| --- | --- |
| `concept`（题目主题文本） | 客户端；有推荐行动时被服务端可信名覆盖 |
| `concept_id` / `course_id` | 客户端可提交，服务端用会话绑定与画像校验 |
| `kind` | 客户端可选，服务端按行动建议校验 |
| `request_id` / `expected_revision` | 客户端（幂等与并发身份） |
| `question_id` / `question_version` / rubric / reference_answer | 服务端（模型产出后由服务端校验并保存） |
| `generation.course_id` | 服务端（会话绑定冻结） |
| `learning_attempt`（正式证据溯源） | 服务端（`evidence-adapter`） |
| 误区目标 | **不存在**：无任何环节保存“这一题针对哪条误区” |

## 3. 关键结论

1. `VerificationOffer` 只是前端 UI 状态（`LearnPage.tsx`），服务端从未记录“本节课在修复哪条误区”。
2. “验证练习”走的是普通 `application` 出题（`PracticePage.tsx` 的 `verification` 分支不发送 `learning_action`），因此验证题与误区没有绑定。
3. 题目结构 `LearningQuestion` 没有目标字段，作答提交 `LearningAttemptSubmission` 也没有；服务端无法回答“这道题在验证哪条误区”。
4. B0 已提供统一权威入口 `resolveTrustedMisconceptionTarget` / `assertTrustedMisconceptionTarget`，但只有 `record_learning_evidence` 使用它，出题链路完全未接入。
5. 学习会话与课程绑定由 `resolveCourseContext` 从持久化绑定解析，客户端无法指定 —— B1 直接复用该权威来源。
