# E5.3-A-R2.4.1 P0：学习证据课程隔离修复

- 工程工作区：`D:\wo\code\MLA-Build-alpha.3-6ae1597\source`
- 分支：`feat/e53-a-r24-alpha4`
- 起始基线：`ba05f08`（0.8.0-alpha.4 首版候选，已由 Codex 独立复核）
- 版本号保持：`0.8.0-alpha.4`（本轮重新构建最终候选包，不改变版本号）
- 本轮未读取/修改真实学习数据、真实 AppData、真实 API Key；未调用真实模型 API。

## 1. 原始问题是否成功复现

**是。先写失败回归测试，再修复生产实现。**

新增 `apps/learning-agent/src/memory/learner/concept-course-isolation.test.ts` 的 F07：

1. `course_python` 已有由 `deriveConceptId("变量", { courseId: "course_python" })` 生成的知识点「变量」，初始掌握度 `0.06`，证据 `["ev_seed_python"]`。
2. 当前真实执行会话绑定 `course_math`。
3. 通过真实 `record_learning_evidence` 工具提交 `concept_id: "变量"`、`kind: "application"`、`result: "incorrect"`、`score: 0.23`、`evaluator: "rubric"`、`evaluator_confidence: 0.8`，不传 `misconception_id`。

修复前运行结果（`.tmp/test-r241-f07-before.log`）：

- F07 失败，首个断言：`expected 0 to be greater than or equal to 1` —— 执行期间 `resolveSessionCourse` 调用次数为 **0**。
- 按旧实现执行路径（与 Codex 独立复现一致）：`resolveExistingConceptIdAlias` 全局按 `concept_name` 命中 Python 知识点并返回其 ID；普通证据分支不读取执行会话归属，证据 `course_id` 为空；Python 掌握度从 `0.06` 被写入新负向证据后变为 `0.04572`，Python 证据列表被追加新证据 ID，数学课程没有独立知识点。

## 2. 根本原因

1. **普通学习证据没有课程归属解析**
   `learner-tools.ts` 中 `recordLearningEvidenceTool.execute` 只在 `if (params.misconception_id)` 分支调用 `resolveSessionCourse`、回填 `course_id` / `session_id`；普通证据（无 `misconception_id`）直接忽略执行会话与服务器绑定，证据 `course_id` 为空。
2. **名称别名解析没有课程作用域**
   旧 `resolveExistingConceptIdAlias(dataDir, inputConceptId)` 在整个 `profile.knowledge_states` 上精确匹配 `concept_name`；Python 课程的「变量」会被数学会话直接复用。并且当 `inputConceptId` 已存在于任意课程时直接原样返回，没有校验该知识点的 `course_id` 是否属于当前会话课程。
3. **提交路径只对误区关联做最终校验**
   `recordEventAndUpdateProfile(... validate)` 的校验回调只检查 `misconception_id`；普通证据在读 profile 到提交之间没有二次绑定/归属校验。`ConceptScopeError` 也需要由单一存储所有者映射为公开错误码，否则会被包装成通用存储错误。

## 3. 修复内容与文件位置

| 文件 | 变更 |
| --- | --- |
| `apps/learning-agent/src/shared/concept-id.ts` | 将既有 `deriveConceptId()` 与 `ConceptIdScope` 移到共享身份模块（算法与哈希输入不变），供学习层与 learner 工具共用同一课程作用域身份机制。 |
| `apps/learning-agent/src/learning/question-request.ts` | 从共享模块导入并原样 re-export `deriveConceptId` / `ConceptIdScope`，既有调用方无需改动；`parseQuestionRequest` 行为不变。 |
| `apps/learning-agent/src/memory/learner/learner-tools.ts` | 重写 `recordLearningEvidenceTool.execute` 与 `resolveExistingConceptIdAlias`：普通证据与误区证据都从实际执行会话（`ctx.sessionManager.getSessionFile()`）解析可信课程；所有证据写入运行时 `session_id` 与服务器解析的 `course_id`；名称/ID 复用限定在可信课程/未归类作用域；在 `validate` 回调内复跑绑定与目标校验。 |
| `apps/learning-agent/src/memory/learner/concept-scope-error.ts` | 新增叶模块，定义 `ConceptScopeError` 与稳定错误码，避免工具与存储层循环依赖。 |
| `apps/learning-agent/src/memory/learner/profile-store.ts` | `LearnerStoreErrorCode` 合并 `ConceptScopeErrorCode`；`toStoreError` 将校验回调抛出的 `ConceptScopeError` 透传为同码公开错误。 |
| `apps/learning-agent/src/memory/learner/concept-course-isolation.test.ts` | 新增 F07–F17 共 11 项回归测试，全部通过真实 `createLearnerTools` → `record_learning_evidence.execute` 执行。 |
| `apps/learning-agent/src/memory/learner/concept-consistency.test.ts` | F05 夹具补齐真实执行会话与课程解析器（`course_python`），继续验证同名别名复用与误区归属不变。 |
| `apps/learning-agent/src/memory/learner/misconception-identity.tool.test.ts` | BF09 夹具改为 `course_a` 会话，断言普通证据现在获得该会话课程归属。 |
| `README.md` | 验证记录链接指向 R2.4.1 报告。 |

未修改：`state-engine.ts`（掌握度公式）、评分/证据权重、误区状态机、推荐排序；未新增平行持久化路径；未迁移、合并或删除任何历史知识点/证据/误区数据。

## 4. 安全处理规则（实现契约）

| 场景 | 处理 | 公开错误码 |
| --- | --- | --- |
| 课程会话，目标 `concept_id` 已存在且 `course_id` 等于当前课程 | 复用该稳定 ID | — |
| 课程会话，无 ID 命中，但当前课程内唯一归一化名称精确匹配 | 复用该稳定 ID | — |
| 课程会话，当前课程内同名匹配多于一个 | 拒绝写入 | `CONCEPT_AMBIGUOUS` |
| 课程会话，目标 ID 已归属另一课程 | 拒绝写入 | `CONCEPT_COURSE_MISMATCH` |
| 课程会话，目标为无 `course_id` 的旧/未归类状态 | 拒绝写入（不把已归类课程证据写入全局状态） | `CONCEPT_UNCLASSIFIED_TARGET` |
| 课程会话，新名称（无匹配） | `deriveConceptId(label, { courseId })` 生成独立课程知识点并归属该课程 | — |
| 课程会话，显式机器 ID（`concept_<hex>`、`concept_*`、点分稳定 ID）且不存在 | 以该 ID 作为新知识点并归属当前课程 | — |
| 未归类会话，同名未归类状态唯一存在 | 复用未归类状态 | — |
| 未归类会话，新名称 | `deriveConceptId(label)` 生成未归类身份，证据无 `course_id` | — |
| 未归类会话，目标为已归类课程知识点 | 拒绝写入；不触碰任何课程 | `CONCEPT_COURSE_MISMATCH` |
| 执行会话缺失 / 未提供解析器 / 解析抛错 / 返回 `unavailable`（含课程归档、非 `in_progress`） | 失败关闭，不写任何事件 | `CONCEPT_SESSION_REQUIRED` / `CONCEPT_SESSION_UNAVAILABLE`；带 `misconception_id` 沿用 `MISCONCEPTION_SESSION_*` |
| 首次解析为课程、提交前绑定改变 | `validate` 内再次解析并拒绝 | `CONCEPT_SESSION_CHANGED`（误区沿用 `MISCONCEPTION_SESSION_CHANGED`） |
| 首次解析后 profile 目标归属/同名匹配变化导致最终 ID 不同 | `validate` 内复算并拒绝 | `CONCEPT_TARGET_CHANGED` |
| 带 `misconception_id` 的证据 | 先执行既有 `assertTrustedMisconceptionTarget` 严格身份校验（`allow_unknown` 策略、`events` 账本、课程与来源校验不变），再执行概念作用域复核 | 既有 `MISCONCEPTION_*` 错误码不变 |

模型传入的 `session_id` / `course_id` 字段一律不被信任：`session_id` 被运行时执行会话覆盖，`course_id` 只取服务器绑定解析结果。

## 5. 修复前后对照（F07 场景）

| 指标 | 修复前（Codex 复现 / 旧路径） | 修复后（实测） |
| --- | --- | --- |
| Python 知识点掌握度 | `0.06 → 0.04572` | **`0.06`（不变）** |
| Python 证据列表 | 被追加新事件/证据 ID | **`["ev_seed_python"]`（不变）** |
| 新证据 `course_id` | 空 | `course_math` |
| 新证据 `session_id` | 未采用执行会话 | `s_math.jsonl` |
| 新证据 `concept_id` | 复用 Python 概念 ID | `concept_25be245efed8`（`deriveConceptId("变量", { courseId: "course_math" })`） |
| 数学知识点掌握度 | 未创建数学知识点 | `0.0381`（初始 `0.05` + 权重 `0.68` 负向证据） |
| 数学知识点 `course_id` | — | `course_math` |
| `resolveSessionCourse` 调用次数 | `0` | **`2`**（执行前 + 提交前复核） |

> 掌握度公式未改动：负向 application 证据 `weight = 0.85 × 1 × 0.8 × 1 = 0.68`，`0.06 + 0.35 × 0.68 × (0 − 0.06) = 0.04572`（旧路径命中 Python）；数学新状态同理从 `0.05` 降为 `0.0381`。

## 6. F07–F17 测试结果

全部位于 `concept-course-isolation.test.ts`，通过真实工具执行，结果：

| 用例 | 覆盖行为 | 结果 |
| --- | --- | --- |
| F07 | 数学会话记录「变量」，Python 同名知识点掌握度与证据完全不变 | PASS |
| F08 | 两门课程都有「变量」，数学会话只命中数学状态，不产生第三条无归属记录 | PASS |
| F09 | 同一课程唯一精确名称匹配（空白/大小写归一化）复用稳定 ID | PASS |
| F10 | 模型直接传入另一课程已有 `concept_id` 被拒绝，零事件写入 | PASS |
| F11 | 新课程首次「变量」获得独立课程作用域身份，不改动已有课程 | PASS |
| F12 | 未归类会话新建未归类身份；直接传课程 ID 被拒绝；分类课程不被污染 | PASS |
| F13 | 解析异常/不可读/课程归档/绑定变化/同名歧义/课程会话写旧未归类状态均安全拒绝 | PASS |
| F14 | 同 `dedupe_key` 重复提交返回 duplicate，掌握度与证据不重复增减 | PASS |
| F15 | 投影重建与复制数据目录模拟重启后，课程隔离与掌握度/证据保持 | PASS |
| F16 | 跨概念 `misconception_id` 仍以 `MISCONCEPTION_OWNERSHIP_MISMATCH` 拒绝，掌握度与误区状态不变 | PASS |
| F17 | 真实 `CourseStore` 创建两门课程并绑定真实会话文件，经工具完成跨课程记录；伪造 `course_id/session_id` 无效 | PASS |

定向测试结果：

- 新增文件单独运行：`11 passed`。
- `memory/learner` 全部测试：`20 files / 263 passed`。
- 相关回归（`e52-b1-targets`、`teaching-entry-agent`、`course-learning-context`、课程编辑持久化与 UI、代码主题、模型配置前后端）：`8 files / 47 passed`。
- 全量测试：`294 files / 3642 passed | 3 skipped | 0 failed`。
