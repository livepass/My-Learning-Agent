# E5.3-A-R2.4 P6 知识点重复与学习证据一致性调查

## 1. 调查范围与方法

- 未读取、未修改任何真实用户学习数据；使用合成 Python 教学夹具（`apps/learning-agent/src/memory/learner/concept-consistency.test.ts`）复现。
- 检查的源码：`src/shared/concept-id.ts`、`src/shared/misconception-fold.ts`、`src/learning/question-request.ts`、`src/learning/question-service.ts`、`src/learning/evidence-adapter.ts`、`src/courses/plan-generator.ts`、`src/memory/learner/auto-profile.ts`、`profile-updater.ts`、`projection.ts`、`state-engine.ts`、`evidence.ts`、`learner-tools.ts`、`agent/course-learning-context.ts`、`agent/system-prompt.ts`。
- 夹具概念标签：`变量`、`Python 变量`、`Python 中的变量`、`变量赋值`、`变量重绑定`、`可变对象与别名`；课程作用域 `course_python` / `course_math`。

## 2. 身份生成与传递机制

| 环节 | 身份来源 | 行为 |
| --- | --- | --- |
| 计划生成 `courses/plan-generator.ts` | `deriveConceptId(concept, { courseId })` | 对模型给出的任务知识点标签做精确字符串哈希，写入 `task.concept_ids` 与 `task.concept_labels` |
| 出题请求 `learning/question-request.ts` | 显式 `concept_id` 或 `deriveConceptId(conceptLabel, { courseId })` | 显式 ID 原样保留；否则按精确标签生成 `concept_<12hex>` |
| 题目/证据 `question-service.ts` / `evidence-adapter.ts` | `question.concept_id` + `question.concept_label` | 证据写入 `context.concept_ids=[concept_id]`，`evidence.concept_id`、`concept_label` 随题目冻结 |
| 教学工具 `memory/learner/learner-tools.ts` | 模型参数 `concept_id` | 之前直接信任模型传入的自由字符串，没有别名解析 |
| 学习档案投影 `projection.ts` / `auto-profile.ts` | `knowledge_states` 以 `concept_id` 为主键 | 同一 `concept_id` 复用状态；`concept_label` 只补全占位名，不改手动名 |
| 误区折叠 `shared/misconception-fold.ts` | 绑定在 `misconception.concept_id` | 仅按同一 `concept_id` 的证据与 fold 规则迁移状态 |

`deriveConceptId()` 的实现（`question-request.ts`）：

```ts
const normalized = label.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const material = courseId ? `course\u0000${courseId}\u0000${normalized}` : normalized;
return `concept_${sha256(material).slice(0, 12)}`;
```

它是稳定、可复现的精确键，不是语义相似度合并；文件注释已明确记录“闭包 vs JavaScript 闭包”会得到不同 id。

## 3. 复现结果与分类

合成夹具中六个标签在同一课程下得到 **6 个不同 `concept_id`**；“变量”与“Python 变量”分别创建两个 `KnowledgeState`，与真实报告“变量 6% / Python 变量 9%”一致。

| 分类 | 含义 | 本轮判定 |
| --- | --- | --- |
| A | 同一 `concept_id` 的不同展示名称 | 未发现。`knowledge_states` 每个 `concept_id` 只有一条记录，`concept_name` 只作为展示名；报告中的两个名称对应两条不同 id 的状态。 |
| B | 同一课程、同一概念的重复身份 | **已确认（报告对）**。`变量` 与 `Python 变量` 在同一课程下是不同 `concept_id`；计划/出题/教学上下文只暴露名称未暴露稳定 ID，模型工具用新措辞 `Python 变量` 写入证据，形成重复身份。 |
| C | 同一知识领域下不同含义的子概念 | 存在且**必须保持独立**：`变量赋值`、`变量重绑定`、`可变对象与别名` 在夹具中保持 4 个独立状态，测试 F04 明确不合并。 |
| D | 不同课程中的独立概念 | 存在且**必须隔离**：同一标签在不同 `courseId` 得到不同 id，证据与状态互不影响（测试 F03）。 |
| E | 证据不足无法确认 | 仅对“真实用户那两条状态当时的具体证据来源”适用：未读取真实数据，无法断言用户当时每一步模型输出；但代码路径与合成夹具足以确认 B 类机制存在。 |

## 4. 证据一致性与误区绑定

- **同一证据重复累计**：未发现。`state-engine.ts` 用 `evidenceIds` Set 跳过已存在的 `evidence_id`；`recordEventAndUpdateProfile` 对相同 `event_id`/`dedupe_key` 返回 `duplicate`；测试 F02 验证重复写入只有 1 条 ledger、证据 id 各出现一次，增量与全量重建的掌握度一致。
- **同一证据计入多个知识点**：证据事件只带单个 `evidence.concept_id`（`context.concept_ids=[concept_id]`）；`evidenceFromEvent` 返回单条证据。只有旧式多 concept_ids 的 `record_learning_event` 会按概念分别投影，这是既有语义，不是本轮报告的重复计数。
- **误区与掌握度绑定**：误区状态按 `concept_id` 存储并由 `misconception-fold.ts` 折叠；测试 F05 证明给“变量重绑定”写证据不会改变“变量”的误区状态，精确显示名别名会回到原 `concept_id`，不会把误区迁移到另一概念。
- **课程作用域**：计划与出题请求把 `courseId` 纳入哈希；学习档案状态记录 `course_id`；测试 F03 验证两门课同名概念互不影响。

## 5. 最小修复（原有身份体系内）

不新建第二套身份体系、不按相似度合并、不删除旧状态、不重写历史数据、不改评分算法：

1. `agent/course-learning-context.ts`：任务知识点输出 `变量（concept_xxx）`；本课程 L1 薄弱状态与到期复习输出 `显示名（concept_id）`；追加明确指令要求 `record_learning_evidence` / `record_learning_event` 复用括号内 ID。
2. `agent/system-prompt.ts` 与 `memory/learner/learner-tools.ts`：工具描述/系统提示要求复用已有 `concept_id`，禁止用中文显示名或换一种说法新建重复 ID；没有现成 ID 的新概念使用稳定英文点分标识。
3. `memory/learner/learner-tools.ts`：`record_learning_evidence` 在写事件前调用 `resolveExistingConceptIdAlias()`——若传入值不是已有 id、但**精确归一化后**等于恰好一个已有状态的 `concept_name`，复用该状态的 `concept_id`；匹配不唯一（例如两门课同名）时保持原值，不做模糊合并。事件、状态与误区校验使用解析后的同一 id。

## 6. 未做与边界

- 未读取真实用户数据，未自动合并其“变量 / Python 变量”两条历史状态；如需合并需由用户/后续版本在明确迁移方案下处理。
- 未改变 `deriveConceptId` 的精确字符串语义（改变它会破坏既有 `concept_<hash>` 与历史证据的对应关系）；语义别名解析不在本轮范围。
- 语义完全相同但措辞不同（如“变量” vs “Python 变量”）仍可能产生不同身份；本轮通过上下文给 ID + 提示/工具契约减少新重复，而不做危险文本合并。

## 7. 测试

`apps/learning-agent/src/memory/learner/concept-consistency.test.ts`（8 项，全部通过）：

- F01 同一标签在计划/出题链路得到同一课程作用域 id；
- 报告对复现（分类 B）；
- F02 同一证据不重复累计，增量与重建一致；
- F03 不同课程身份与状态隔离；
- F04 不同子概念不错误合并；
- F05 精确显示名别名复用原 id，误区不迁移；
- F06 原有评分/掌握度公式无意外变化；
- 历史自由文本 `Python 变量` 事件不被追溯重写。
