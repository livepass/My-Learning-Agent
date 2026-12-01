# E5.2-A 误区机制与链路图

基准：`58766c3`（tree `04e1136`）
说明：本文件是 `source-audit.md` 的结构化补充；坐标为源码路径，不是设计目标。

---

## 1. 误区机制结构

```text
LearningEvent
  payload / derived_signals.misconception_candidates[]
        │
        ▼
auto-profile.updateMisconceptionsFromEvent()          ← 唯一自动创建入口
  id = misc_<normalized description>.slice(0,24)
  status = active, evidence_ids = [trigger event_id]
        │
        ▼
LearnerProfile.misconceptions[]
  { misconception_id, concept_id, description,
    status, severity, confidence, evidence_ids,
    manual.status?, … }                                ← 无 course_id
        │
        ├── projectLearnerKnowledge()                   ← 只把 active 当误区
        │     hasActiveMisconception = any(status==="active")
        │     → state_label = "misconception"
        │
        └── recommendNextLearningActions()
              active_misconception → action "learn"
```

证据侧：

```text
LearningEvidence.misconception_id?                      ← 字段存在
        │
        ▼
applyEvidenceToLinkedMisconception(profile, evidence)
  需要 id 与 concept_id 同时匹配
  incorrect/partial → active
  correct + 质量门槛 → repairing
  无 resolved / stale 自动路径
```

两条链在 `misconception_id` 上相接，但正式 B2 证据从不产生该字段。

---

## 2. E5.1 教学 → 验证练习流程（实际字段）

```text
recommendNextLearningActions()
  concept_id / reason_code=active_misconception
        │
        ▼
action-context（服务端视图）
  concept: { concept_id, name, course_id }
  recommendation: { action: learn, reason_code, evidence_basis }
  misconceptions: [ { misconception_id, description, severity } ]   ← 有 ID，但仅视图
        │
        ▼
LearnPage 教学确认 / VerificationOffer
  conceptId / courseId / reasonCode / sessionId                     ← 丢 ID
        │
        ▼
chat 教学行动块
  目标知识点 / 课程 / 误区描述文本 / 教学要求                        ← 丢 ID
        │
        ▼
PracticePage 验证练习
  actionIntent { action: verification, conceptId, courseId, reasonCode }
        │
        ▼
出题请求 QuestionGenerationRequest
  concept / concept_id / kind / learning_action?                    ← 无 ID
        │
        ▼
LearningQuestion
  concept_id / concept_label / kind / generation(course_id…)        ← 无 ID
        │
        ▼
LearningAttempt → ValidatedLearningAssessment
  question / answer / rubric criteria                               ← 无 ID
        │
        ▼
buildEvidenceFromAssessment()
  concept_id / kind / result / hint / evaluator / course_id         ← 无 ID
        │
        ▼
LearningEvidence
  misconception_id = undefined                                      ← 断点
        │
        ▼
applyEvidenceToLinkedMisconception() → return false（无 ID）
```

---

## 3. 身份传递矩阵

| 阶段 | course_id | concept_id | misconception_id | question_id | attempt_id |
|---|---|---|---|---|---|
| 推荐 | 有 | 有 | 无（仅 reason 布尔） | — | — |
| action-context | 有 | 有 | **有（视图）** | — | — |
| 教学确认落 URL | 有 | 有 | 无 | — | — |
| 教学 chat 块 | 有 | 有 | 无（描述文本） | — | — |
| 验证 Offer | 有 | 有 | 无 | — | — |
| 出题请求 | `learning_action` 内有 | 有 | 无 | — | — |
| 持久化题目 | `generation.course_id` | 有 | 无 | 有 | — |
| 作答 | 通过题目 | 有 | 无 | 有 | 有 |
| 评分 | 通过题目 | 有 | 无 | 有 | 有 |
| 正式证据 | `evidence.course_id` | 有 | **无** | provenance 有 | provenance 有 |
| 画像 | state 有 | 有 | 误区表有（无外键） | 无 | 无 |

**断点**：`action-context` 之后的第一跳（`LearnPage` 的 `VerificationOffer`）就丢掉了 `misconception_id`；即使补上，出题/题目/评分/适配器也都没有承载字段。

### 3.1 前提修正：`misconception_id` 本身不保证唯一

上表的“有 ID”只在**单条记录内**成立。E5.2-A-Final 实测（`docs/e5/E5.2-A-Final/misconception-identity-validation.md`）：

```text
misc_<前 24 个规范化字符(description)>
find 只比较 misconception_id，不比较 concept_id
```

因此不同知识点/不同课程的同名误区会合并为一条，课程 B 作用域读不到自己的误区，且其事件 ID 会挂到课程 A 的记录上。**在修好这一层之前，矩阵里“补上 misconception_id 就能关联”的推论不成立**——ID 只能证明“某个知识点下有这条描述”，不能证明“就是我正在验证的这条”。

---

## 4. 正式证据关联断点（按层）

| 层 | 是否可承载 | 实际 |
|---|---|---|
| 推荐 | 只有 reason 与布尔 | 无具体目标 |
| action-context | 有误区视图 ID | 未进入后续 UI 状态 |
| LearnPage / Offer | 只有 concept/course/reason | 丢失 |
| 出题请求 | 无字段 | 丢失 |
| `LearningQuestion` | 无字段 | 丢失 |
| `LearningAttempt` | 无字段 | 丢失 |
| `ValidatedLearningAssessment` | 无字段 | 丢失 |
| `buildEvidenceFromAssessment` | 无参数 | 丢失 |
| `LearningEvidence` | 有可选字段 | 正式路径恒为 undefined |
| `applyEvidenceToLinkedMisconception` | 有则可用 | 永远不满足前置 |

单点补字段不够：至少需要「题目目标 + 证据适配器」两处，否则题目无法证明针对该误区，证据也无法携带已验证 ID。此外 §3.1 的 ID 唯一性必须先修复，否则“已验证”本身就是假命题。

---

## 5. 可复用模块清单

| 能力 | 现有实现 | 复用方式 |
|---|---|---|
| 误区记录与状态 | `types.ts` / `state-engine.ts` | 直接使用，不新建引擎 |
| 证据质量规则 | `evidence.ts`（kind/hint/confidence/weight） | 直接使用 |
| 人工保护 | `manual.status.at_seq` | 保持 |
| 投影与推荐 | `projectLearnerKnowledge` / `recommendNextLearningActions` | 扩展 `repairing` 的语义，不改优先级算法 |
| 正式证据构造 | `buildEvidenceFromAssessment` | 增加一个已校验字段 |
| 题目冻结身份 | `LearningQuestion.generation` | 增加目标误区字段 |
| 出题请求校验 | `parseQuestionRequest` / `validateRequest` | 增加误区归属校验 |
| Agent 证据工具 | `record_learning_evidence` | 不作为正式通道；可复用其参数形态 |

---

## 6. 不应重复研发

- 新的误区状态引擎；
- 新的掌握度/稳定性/证据权重模型；
- 新的推荐排序算法；
- 新的 B2 状态机；
- 新的误区识别模型（本轮只审查现有候选入口）；
- 以 Agent 工具替代正式 B2 证据通道。
