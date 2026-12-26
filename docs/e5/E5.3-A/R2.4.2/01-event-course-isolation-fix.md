# E5.3-A-R2.4.2 P0：学习事件与学习证据课程隔离统一修复

- 工程工作区：`D:\wo\code\MLA-Build-alpha.3-6ae1597\source`
- 分支：`feat/e53-a-r24-alpha4`
- 起始基线：`4236c16`（R2.4.1 文档整理提交，Codex 独立复核对象）
- 版本号保持：`0.8.0-alpha.4`（Alpha.4 未正式发布，不升版本）
- 旧候选包 SHA-256：`b4b0f9522a3873e6e1f2c41118e8c649b73c56a2fdfdfb79f4ae125359a9f210`
- 本轮未读取/修改真实学习数据、真实 AppData、真实 API Key；未调用真实模型 API；未迁移历史数据；未安装/卸载当前真实账户应用；未推送远程。

## 1. 原始问题是否成功复现

**是。先写失败回归测试，再修复生产实现。**

新增 `apps/learning-agent/src/memory/learner/learning-event-course-isolation.test.ts`（F18–F30，共 13 项）。
修复前首次运行（`npx vitest run ...learning-event-course-isolation.test.ts`）：`12 failed | 1 passed (13)`，日志见 `.tmp/r242-first.log` / `/tmp/r242-first.log`：

- F18/F19/F23/F24/F29：`AssertionError: promise resolved ... 学习事件已记录并同步画像` —— 数学会话通过 `record_learning_event` 写入 Python 知识点成功（P0-01）。
- F21/F26/F28/F30：`LearnerStoreError: 该知识点尚未形成课程归属，不能在课程会话中写入`（`CONCEPT_UNCLASSIFIED_TARGET`）—— 讲解后无法记录证据（P0-02）。
- F20：讲解创建的知识状态 `course_id` 为空、`concept_name` 为哈希占位（P0-02 根因）。
- F27/F28：错误练习产生固定掌握度增量（P0-03）。

### 1.1 实际修复前后数据对照

对照脚本 `.tmp/r242-compare.mjs` 使用**同一组真实生产工具调用**，分别运行于 R2.4.1 的编译产物（备份于 `.tmp/r242-before-dist`）与 R2.4.2 重新构建的 `apps/learning-agent/dist`；课程、会话绑定、`CourseStore`、resolver 契约均与生产一致，从空档案开始。原始输出：`.tmp/r242-before-data.json`、`.tmp/r242-after-data.json`。

| 场景 | 修复前（R2.4.1） | 修复后（R2.4.2） |
| --- | --- | --- |
| P0-01：Python 先用证据建立「变量」（掌握度 `0.2761`），数学会话用 `record_learning_event(exercise_attempt, concept_ids=[Python ID], result=incorrect, score=0.23)` | 写入成功 `recorded`；Python 掌握度 **`0.2761 → 0.3061`**；`evidence_ids` 追加 `evt_749895a9` 与 `legacy_evt_749895a9_...`；事件账本 `1 → 2` | 拒绝 **`CONCEPT_COURSE_MISMATCH`**；Python 掌握度保持 `0.2761`，`evidence_ids` 不变；事件账本保持 `1` |
| P0-02：空档案 → 数学课程会话 `record_learning_event(concept_explained, concept_ids=[deriveConceptId("变量",{courseId:数学})])` → 用名称「变量」记录证据 | 讲解后状态 `course_id = null`、掌握度 `0.05`；后续证据返回 **`CONCEPT_UNCLASSIFIED_TARGET`**；`states=1, events=1` | 讲解后状态 `course_id = 数学课程 ID`、掌握度 `0.05`；后续证据 **`recorded`**，复用同一知识点；`states=1, events=2` |
| P0-03：空档案 → 讲解 → `record_learning_event(exercise_attempt, result=incorrect, score=0.23)` | 掌握度 **`0.05 → 0.08`**（固定 `+0.03`）；`MASTERY_DELTAS.exercise_attempt = 0.03` | 掌握度 **`0.05 → 0.05`**；`MASTERY_DELTAS.exercise_attempt` 不存在 |

## 2. 根本原因

1. **P0-01 学习事件没有复用可信课程归属**
   R2.4.1 只把 `resolveSessionCourse` 用在 `record_learning_evidence`。`recordLearningEventTool.execute` 直接把模型提供的 `params.context` 交给 `createLearningEvent`，`session_id` / `course_id` 完全来自模型；`context.concept_ids` 未经过 `resolveExistingConceptIdAlias` 的课程作用域解析，也没有 `validate` 提交前复核。因此跨课程 ID 可以直接写入 `knowledge_states`。
2. **P0-02 结构化事件没有可信课程归属字段**
   `LearningEvent` 只在 `event.evidence.course_id` 里保存课程归属；结构化事件（讲解/练习/目标）没有 `evidence` 对象。`auto-profile.ts::ensureKnowledgeState` 只读 `event.evidence?.course_id`，所以讲解创建的状态永远是未归类。R2.4.1 的严格校验随后把该状态判为 `CONCEPT_UNCLASSIFIED_TARGET`，形成"讲解之后无法记录证据"的阻断。投影重建（`replayEvents` → `applyLearningEventToProfile`）读同一事件，因此重启/重建也无法恢复归属。
3. **P0-03 固定掌握度增量与正式评分职责重叠**
   `evidenceFromEvent` 把 `exercise_attempt` 转为 legacy evidence（`metadata.legacy = true`，`state-engine` 明确跳过其计分，只累计 exposure/retrieval）。正式掌握度来自 `record_learning_evidence` / `buildEvidenceFromAssessment` 的确定性证据投影。但 `auto-profile.ts::MASTERY_DELTAS.exercise_attempt = 0.03` 在事件折叠时无条件给每个知识点加 `0.03`：`result=incorrect` 也获奖励，并且当同一次答题再由证据工具记录时，等于两条路径各计一次分。

**原设计与真实调用路径（先明确再修复）**：`record_learning_event` 的职责是记录结构化学习事实（接触、练习、目标、偏好、误区候选）；`record_learning_evidence` 与正式答题 `buildEvidenceFromAssessment` 的职责是记录权威评分结果；`state-engine.ts::projectKnowledgeState` 是唯一的掌握度评分公式（`LEARNING_RATE * weight * (observed - mastery)`，`observed` 由 `result`/`score` 决定）。修复不触碰该公式，只移除启发式固定奖励与统一事件归属，属于最小修复，不涉及整体掌握度算法设计变更。

## 3. 修复内容与文件位置

| 文件 | 变更 |
| --- | --- |
| `apps/learning-agent/src/memory/learner/types.ts` | `LearningEvent` 新增服务端写入的 `course_id?: string`（可信课程归属，落入事件账本）；缺失表示未归类，不追溯认领历史数据。 |
| `apps/learning-agent/src/memory/learner/learner-tools.ts` | 抽出**唯一**可信解析机制 `resolveTrustedCourse()`（`executingSessionId` + `deps.resolveSessionCourse`），以及 `scopeMatches` / `makeCommitScope` / `evidenceScopeOf` / `assertFinalConceptTarget`；`record_learning_event` 与 `record_learning_evidence` 共用。`record_learning_event` 现在覆盖模型声明的 `session_id`、写入 `course_id`、对 `context.concept_ids` **逐个**做课程作用域解析，任一非法目标整体拒绝，并在 `recordEventAndUpdateProfile(... validate)` 单写者临界区内复跑绑定与目标校验。 |
| `apps/learning-agent/src/memory/learner/auto-profile.ts` | `MASTERY_DELTAS` 移除 `exercise_attempt`（保留 `milestone_reached` / `self_assessed` 与显式 `derived_signals.mastery_delta` 兼容）；`updateKnowledgeFromEvent` 改用 `event.course_id ?? event.evidence?.course_id` 创建知识状态，使投影重建/重启可从账本复现归属。 |
| `apps/learning-agent/src/memory/learner/evidence.ts` | `legacyEvidence` 把事件的可信 `course_id` 带入派生证据视图，保证讲解/练习/答题/证据/档案投影对知识点归属的判断一致。 |
| `apps/learning-agent/src/memory/learner/learning-event-course-isolation.test.ts` | 新增 F18–F30 共 13 项；从空档案开始，使用真实 `CourseStore`、真实会话绑定、生产同款 resolver；F29/F30 使用真实 `registerLearningExtension` 注册的完整工具集。 |
| `apps/learning-agent/src/memory/learner/auto-profile.test.ts` | 更新固定增量断言为"错误练习不获奖励"，新增"结构化事件 `course_id` 创建课程归属状态"用例。 |
| `docs/e5/E5.3-A/R2.4.2/*.md`、`README.md` | 本修复报告、回归与构建报告；验证记录链接指向 R2.4.2 报告。 |

未修改：`state-engine.ts` 评分公式、证据权重 `evidenceWeight`、误区身份与状态机、正式答题 `answer-service.ts` / `evidence-adapter.ts`、`dedupe-index.ts` 指纹、`profile-store.ts` 单写者实现、`CourseStore` 与会话绑定、`shared/concept-id.ts` 派生算法。未删除任何工具、未关闭学习记录功能、未新增平行持久化路径、未自动认领/迁移/合并任何历史未归类数据。

## 4. 安全处理规则（实现契约）

| 场景 | 处理 | 公开错误码 |
| --- | --- | --- |
| 课程会话写入已归属本课程的知识点（ID 或同课程唯一名称） | 复用稳定 ID，事件写入可信 `course_id` 与真实 `session_id` | — |
| 课程会话写入另一课程的知识点 ID | 整体拒绝，账本与档案不变 | `CONCEPT_COURSE_MISMATCH` |
| 课程会话写入无 `course_id` 的历史/未归类状态 | 整体拒绝，不自动认领 | `CONCEPT_UNCLASSIFIED_TARGET` |
| 未归类会话写入已归属课程的知识点 | 整体拒绝 | `CONCEPT_COURSE_MISMATCH` |
| 多知识点事件中任一目标非法 | 收集全部解析结果后整体拒绝，不部分提交 | 对应目标错误码 |
| 课程归属不可读 / 已归档 / resolver 抛错 | fail closed | `CONCEPT_SESSION_UNAVAILABLE` |
| 无真实执行会话且事件会影响 `knowledge_states` | fail closed | `CONCEPT_SESSION_REQUIRED` |
| 提交前绑定变化 / 目标变化 | 单写者 `validate` 内复核并拒绝 | `CONCEPT_SESSION_CHANGED` / `CONCEPT_TARGET_CHANGED` |
| 模型伪造 `session_id` / `course_id`（`context` 或 `payload`） | 从运行时上下文与服务器绑定覆盖，伪造字段不进入 `context` | — |
| 不影响 `knowledge_states` 的事件（目标/偏好声明）在无 resolver 的旧运行时 | 保持原行为，仅记录事实，不写课程归属 | — |

R2.4.1 的 F07–F17 严格课程归属校验未放宽：全部 11 项继续通过。
