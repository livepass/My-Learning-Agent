# E5.2-A 误区机制源码审查

审查日期：2026-12-01
基准：`58766c37e7cd4f2ef73ccd9d57fcab89f2a2118c`（tree `04e113608286c0595ba6cd9885ec21953f692fab`）
分支：`research/e52-a-misconception-audit`
性质：只读审查 + 隔离受控实验；**未修改生产代码**。

---

## 1. 基准核实

| 项目 | 值 |
|---|---|
| `origin/main` | `58766c3`（PR #29 合并后的 E5.1 封存版本） |
| `origin/main^{tree}` | `04e1136`（与任务书一致） |
| E5.1 测试基线 | 231 文件 / 2798 用例 / 2795 通过 / 0 失败 / 3 跳过 |
| 本轮分支 | `research/e52-a-misconception-audit`（从 `58766c3` 创建） |
| 生产代码改动 | **无** |

---

## 2. 误区数据模型（B1）

`apps/learning-agent/src/memory/learner/types.ts:121`

```ts
interface Misconception {
    misconception_id: string;
    concept_id: string;
    description: string;
    status: "active" | "repairing" | "resolved" | "stale";
    severity: number;
    confidence: number;
    first_seen_at: string;
    last_seen_at: string;
    evidence_ids: string[];
    repair_strategy: string;
    manual?: Partial<Record<MisconceptionManualField, ManualStamp>>;
}
```

| 核查项 | 结论 | 证据 |
|---|---|---|
| `misconception_id` 由谁生成 | `auto-profile.updateMisconceptionsFromEvent()`：`misc_${normalizeIdPart(description).slice(0,24)}` | `auto-profile.ts:459–485` |
| 是否有重复识别机制 | 无独立识别器；同一描述得到同一 ID，按 ID 去重；不同描述生成不同 ID（可能语义重复） | 同上 |
| 创建是否需要真实学习证据 | **不要求**。来源是事件上的 `derived_signals.misconception_candidates`，候选由模型/工具提出；`evidence_ids` 记录的是触发事件的 `event_id`，不是作答证据 | `auto-profile.ts:459–481` |
| 是否直接携带课程身份 | **没有 `course_id`** | `types.ts:121–133` |
| 课程归属如何推导 | 通过 `concept_id` → `KnowledgeState.course_id` → 课程作用域过滤（`context-pack.ts` / `courses.ts`） | `context-pack.ts:165–183`、`courses.ts:541–549` |
| 同一知识点多个误区 | 允许；按 `misconception_id` 区分，`concept_id` 相同 | A03 实验 |
| 历史未归类知识点中的误区 | 跟随其 `concept_id` 的 state；state 无 `course_id` 时保持未归类，不追溯 | `types.ts:77–84` |
| 人工修改保护 | `manual.status` 的 `at_seq` 与事件 `eventSeq` 比较；只有更新的事件才能改状态 | `state-engine.ts:279–281`、A17 |

---

## 3. 误区创建与写入入口（B2）

| 入口 | 触发条件 | 身份来源 | 证据来源 | 去重 | 状态更新 | 权限/课程边界 |
|---|---|---|---|---|---|---|
| 普通 AI 对话 / Agent | 模型调用 `update_learner_profile` 或事件携带 `misconception_candidates` | 模型给出描述；`auto-profile` 生成 `misc_...`；`concept_id` 取事件 `context.concept_ids[0]` 或 `general` | 触发事件（可能是 `concept_explained`，不要求作答） | 按生成 ID | 新记录 `active`；已有记录只追加 event id | Agent 工具可直接写 `misconceptions[]`；无 course_id |
| `record_learning_evidence`（Agent） | 模型对某次练习记录证据 | 参数 `misconception_id` 可选 | 事件证据本身 | `dedupe_key` | 经 `recordEventAndUpdateProfile` → projection → `applyEvidence...` | **不校验该 ID 是否存在/属于该 concept**（`createLearningEvidenceEvent` 直接写入） |
| 自动画像 `auto-profile` | 事件 `derived_signals.misconception_candidates` 非空 | 同上 | 触发事件 | 同上 | 新记录 `active` | 无证据门槛 |
| 正式 B2 评分 | 作答 → 评分 → 证据 | **没有误区身份** | 真实作答 | 事件去重 | 无误区转换（证据无 ID） | 课程/知识点身份完整 |
| 用户编辑档案 | UI/接口写 profile | 用户 | 无 | 按 ID 合并 | 可置任意状态（含 resolved/stale） | 人工保护 |
| 前置知识诊断 | `assess_learning_prerequisites` | 模型推断 | 诊断结果 | — | 不直接创建 `Misconception`（只影响画像/教学） | — |

**关键区分**：

```text
模型提出误区候选（description）
    ≠ 误区得到作答证据确认
    ≠ 正式证据可关联该误区
```

`auto-profile` 的 `evidence_ids: [event.event_id]` 容易被误读为“有证据”；它记录的是触发事件的 ID，正式作答证据（`evt_*`）不会自动进入该数组。

---

## 4. 状态引擎（C）

`apps/learning-agent/src/memory/learner/state-engine.ts:264`

```ts
export function applyEvidenceToLinkedMisconception(profile, evidence, options) {
    if (!evidence.misconception_id) return false;
    const target = profile.misconceptions.find(item =>
        item.misconception_id === evidence.misconception_id
        && item.concept_id === evidence.concept_id);
    if (!target) return false;
    // 追加 evidence_id（去重）
    if (incorrect || partial) → active
    else if (correct && isRetrieval && hint<=1 && conf>=0.7 && weight>=0.25) → repairing
}
```

### 4.1 实际规则

| 条件 | 结果 | 证据 |
|---|---|---|
| 无 `misconception_id` | 不更新 | A01 |
| ID 不存在 | 不更新、不追加证据 ID | A04 |
| ID 存在但 `concept_id` 不匹配 | 不更新 | A05 |
| `incorrect` / `partial` | `active` | A10/A11 |
| `correct` + 检索型 + `hint<=1` + `evaluator_confidence>=0.7` + `weight>=0.25` | `repairing` | A02/A09 |
| `unknown` | 只追加证据 ID，状态不变 | A12 |
| 重复同一 `evidence_id` | 不重复追加、不重复转换 | A18 |

`isRetrieval`（`state-engine.ts:34`）：`guided_recall | free_recall | application | transfer`；`exposure`、`recognition`、`self_report`、`manual_override` 不算。

`evidenceWeight`（`evidence.ts:73`）：

```text
KIND_WEIGHT × HINT_WEIGHT[hint] × clamp01(evaluator_confidence) × spacingWeight(delay)
```

`KIND_WEIGHT`：exposure 0、recognition .25、guided_recall .45、free_recall .75、application .85、transfer 1、self_report .1、manual_override 1；`HINT_WEIGHT`：`[1, .8, .5, .1]`。

### 4.2 状态产生路径

| 状态 | 自动路径 | 其他路径 |
|---|---|---|
| `active` | 创建时；`incorrect`/`partial` 证据 | 人工/导入 |
| `repairing` | 合格正确证据 | 人工 |
| `resolved` | **无自动路径**（A14/A15 两次正确仍 repairing） | 人工/导入 |
| `stale` | **无自动路径** | 人工/导入 |

本轮在非测试生产代码中未找到 `status = "resolved"` 或 `"stale"` 的赋值。

### 4.3 人工保护与重放

- `manual.status.at_seq` 大于事件 `eventSeq` 时，证据不能改状态（A17：seq 50 保持 `resolved`，seq 101 才改 `active`）；
- 证据修正（correction）通过 projection 重放；**E5.2-A-Final 已用真实 correction 补测**：有效证据变为 `unknown` 后，`repairing` 被撤销回 `active`（A19F）；
- **E5.2-A-Final 已用真实持久化重建补测**：A20-F1–F4 业务字段一致，A20-F5 发现无账本来源的 derived 掌握度会被重置（详见 `docs/e5/E5.2-A-Final/correction-rebuild-validation.md`）。

---

## 5. E5.1 教学与验证练习链路（D）

| 阶段 | 携带的信息 | 是否含 `misconception_id` |
|---|---|---|
| 推荐 `LearningRecommendation` | `concept_id`、`concept_name`、`reason_code=active_misconception`、`evidence_basis.has_active_misconception` | 否（只有布尔与描述） |
| `POST /api/learner/action-context` | `misconceptions: ActionMisconceptionView[]`（描述/严重度） | 视图含 `misconception_id`（`action-context.ts:110`） |
| 教学 `chat` 行动块 | 目标知识点、课程、误区描述、教学要求 | **否**（只传描述文本） |
| `VerificationOffer` / URL | `conceptId`、`courseId`、`reasonCode`、`sessionId` | 否 |
| 出题请求 `QuestionGenerationRequest` | `concept_id`、`concept_label`、`kind`、可选 `learning_action` | 否 |
| 持久化 `LearningQuestion` | `concept_id`、`concept_label`、`kind`、`generation` | 否 |
| 评分 `ValidatedLearningAssessment` | 题目/attempt/rubric/criteria | 否 |
| 正式证据 `LearningEvidence` | `concept_id`、`kind`、`result`、`hint`、`evaluator`、`course_id`、`learning_attempt` | **否**（`buildEvidenceFromAssessment` 未传） |

**结论**：误区身份在「行动上下文视图」中存在，但从教学 → 验证练习 → 出题 → 题目 → 评分 → 正式证据的链路上**全部丢失**；正式 B2 证据没有任何字段可以表达“这次作答针对哪条误区”。

---

## 6. 字段传递矩阵（E）

| 字段 | 出题请求 | 持久化题目 | 作答 | 正式证据 | 画像 |
|---|---|---|---|---|---|
| `course_id` | 仅 `learning_action.course_id` | `generation.course_id` | 通过题目 | `evidence.course_id`（来自题目） | state.course_id |
| `concept_id` | 有 | 有 | 有 | 有 | 有 |
| `misconception_id` | **无** | **无** | **无** | **无** | 误区表有，无外键 |
| `question_id` | 无（生成后得） | 有 | 有 | `learning_attempt.question_id` | 无 |
| `attempt_id` | 无 | 无 | 有 | `learning_attempt.attempt_id` | 无 |

`buildEvidenceFromAssessment`（`learning/evidence-adapter.ts:33`）只复制 `concept_id`、`concept_label`、`kind/result/score/hint`、`evaluator`、`session_id`、`course_id` 与 attempt provenance；**没有 `misconception_id` 参数**。

### 6.1 Agent 工具 vs 正式 B2

| 项目 | `record_learning_evidence`（Agent） | 正式 B2 |
|---|---|---|
| 可携带 `misconception_id` | 是（可选参数） | 否 |
| 服务端校验 ID 存在/归属 | **否**（`createLearningEvidenceEvent` 直接写入；状态引擎找不到时静默忽略） | 不适用 |
| 证据来源 | 模型判断 | 真实作答 + rubric 评分 |
| 课程身份 | 可选 `session_id`，无强制课程校验 | 题目冻结的 `course_id` |
| 幂等 | `dedupe_key` | 事件去重 + finalize 幂等 |

因此 Agent 工具**不能**被当作“可信误区关联”的现成通道：它既没有服务端归属校验，也不是正式评分证据。

---

## 7. 可复用模块

| 模块 | 可复用点 |
|---|---|
| `Misconception` + `applyEvidenceToLinkedMisconception` | 已有 active/repairing 转换与人工保护 |
| `projectLearnerKnowledge` | 已把 `active` 映射为 `misconception` 标签 |
| `recommendNextLearningActions` | 已有 `active_misconception` 规则 |
| `action-context` | 已向教学视图提供误区 ID/描述 |
| `buildEvidenceFromAssessment` | 已是正式证据唯一构造点，可扩展一个字段 |
| `LearningQuestion.generation` | 已有冻结的请求/课程身份，可扩展目标误区 |
| `recordEventAndUpdateProfile` / projection | 单一写入与重放路径，无需新引擎 |

---

## 8. 审查结论摘要

1. 系统能**创建**误区记录，但“创建”主要来自模型候选，不要求正式作答证据。
2. 误区身份是 `misconception_id + concept_id`，课程通过知识点间接归属，没有直接课程字段。
3. 正式 B2 证据无法关联误区的根因是**链路每一层都没有该字段**，不是单点过滤。
4. 状态引擎只实现 `active ↔ repairing`；`resolved/stale` 无自动路径。
5. 关联合格正确证据会让误区进入 `repairing`，但推荐系统只认 `active`，随后转入普通 `fragile_evidence` 练习。
6. 现有题目与评分不针对具体误区，无法判断“原误区是否修复”。
