# 现有系统调用链与开源机制审查

> 基线 commit `c86b350`（Main 结果已归档）。本轮真实模型调用 **0 次**。

## 1. 实际调用链

下表只登记**源码中实际存在**的调用；「计划中」一列标出任务书设想但代码里没有的环节。

| 环节 | 文件与函数 | 输入 | 输出 | 权威写入者 | 持久化 | 失败行为 | 恢复 | 对下游的影响 |
|---|---|---|---|---|---|---|---|---|
| 题目生成 | `learning/question-service.ts` → `question-generator.ts` | 会话、概念、可选 `repair_target` | `LearningQuestion`（冻结 rubric、可选 `diagnostic_plan`） | 服务端 | 是（会话记录） | 409 + 稳定错误码 | 可重试出题 | 决定后续一切 |
| 权威修复目标 | `learning/repair-target.ts` `resolveRepairTarget` | 会话、`concept_id`、服务端解析的 `course_id`、候选 `misconception_id` | `RepairTargetResolution`（`ok` / `refused` + 码） | 服务端纯函数 | 否（写入 question） | 12 个具名拒绝码 | — | 只有 `trusted` 且 `active/repairing` 才能成为目标 |
| 冻结诊断计划 | `learning/diagnostic-plan.ts` `validateDiagnosticPlan` | 模型提案 | `MisconceptionDiagnosticPlan` 或错误列表 | 服务端 | 随题目冻结 | 校验失败拒绝整份计划 | — | E2 唯一可读的计划来源 |
| 学习者作答 | `learning/contracts.ts` `prepareLearningAttempt` | checkpoint、题目、提交 | `LearningAttempt`（含 `hints` 快照） | 服务端 | 是 | `checkpoint_conflict` | 乐观并发 | 绑定尝试身份 |
| 提示快照 | `learning/contracts.ts` `captureHintSnapshot` | 题目、曝光历史、`through_sequence` | `{hint_level, answer_revealed, exposure_ids}` | 服务端重算，不信调用方 | 随 attempt | 历史非法即抛错 | — | 决定 evidence 的 `kind` |
| 普通评分 | `learning/scoring.ts` + `answer-service.ts` `evaluateAttempt` | 作答、rubric | `ValidatedLearningAssessment` | 服务端校验模型输出 | 是 | 422 `invalid_assessment`，**整份评估失败** | 有限重试 | 失败会连带丢掉诊断 |
| 专项诊断 | `learning/diagnostic-derive.ts` `evaluateDiagnosis` | 冻结计划、作答、原始观察 | `DiagnosticOutcome`（verdict + basis） | 服务端纯函数 | 随 assessment | 拒绝码（`MALFORMED_OUTPUT` 等） | — | 只在普通评分通过后才被保存 |
| 结果持久化 | `learning/record-store.ts` `publicAttemptView` | attempt | 公开视图：**只有** `verdict` + `learner_summary` | 服务端 | 是 | — | — | 指标、组结构、引文、answer hash 不外泄 |
| 普通学习证据 | `learning/evidence-adapter.ts` `buildEvidenceFromAssessment` | attempt、`learner_id` | `LearningEvent`（`evidence` 字段） | 服务端 | 经 `answer-service.ts:643` 写入 | 抛 `LearningContractError` | 幂等去重 | **不写 `misconception_id`**（见 §4） |
| 事件日志 | `memory/learner/event-log.ts` `recordEventAndUpdateProfile` | 事件 | 追加 + 投影 | 唯一写入者 | 是 | 去重 | 崩溃窗口 A–F | 画像唯一来源 |
| 画像投影 | `memory/learner/projection.ts` `replayEvents` / `projectLearnerKnowledge` | 事件流 | `LearnerProfile` 派生字段 | 服务端 | 是 | 确定性重放 | 可重建 | 误区状态 |
| 误区状态 | `memory/learner/state-engine.ts` `applyEvidenceToLinkedMisconception` | profile、带 `misconception_id` 的 evidence | 改 `status` | 服务端 | 随画像 | 无链接即返回 false | 重放确定 | 见 §2 |
| 教学推荐 | `learning/recommendations.ts` `activeMisconceptions` | profile | 只读 `status === "active"` | 只读 | — | — | — | `repairing` 不进推荐 |

**计划中但不存在**：没有任何环节把 B2 诊断作为证据写入事件日志；没有独立的「专项认知事件」类型；没有 `verification` / `review` 入口去为 `resolved` 误区生成复核题。

## 2. 误区生命周期：谁能改状态

四种状态 `active | repairing | resolved | stale`（`types.ts:125`）。全部写入路径：

| 路径 | 位置 | 能写什么 | 约束 |
|---|---|---|---|
| 链接证据投影 | `state-engine.ts:264` `applyEvidenceToLinkedMisconception` | `incorrect`/`partial` → `active`；**无引导**、`hint_level ≤ 1`、`confidence ≥ 0.7`、`weight ≥ 0.25` 的 `correct` → `repairing` | 只处理带 `misconception_id` 的 evidence；**永远不写 `resolved` / `stale`** |
| 画像重建 | `projection.ts:170-176` | 先把所有非手动误区重置为 `active`，再按账本重放 | 手动字段（`manual.status`）跳过 |
| 手动修改 | `profile-updater.ts:116` `markMisconceptionManual` → `mergeMisconceptionRecords` | 任意状态 | 写入 `manual.status = {at_seq, edit}`；此后 `eventSeq > at_seq` 的证据才能改状态 |
| 工具写入 | `learner-tools.ts` `record_learning_evidence` / `patch_learner_profile` | 同上 | 需真实执行会话 + 服务端课程；提交时用 `assertTrustedMisconceptionTarget` 复验 |
| 自动画像 | `memory/learner/auto-profile.ts` | 知识状态增量 | 不碰误区状态 |

**结论**：`resolved` 与 `stale` 在现有代码中**只能由人工或工具写入**，派生路径无法到达。这是 B3 要打破的边界，也是它必须补的东西。

## 3. 知识状态与误区状态的耦合点

一处真实耦合（`state-engine.ts:165`）：

```ts
if (options.hasActiveMisconception) stateLabel = "misconception";
```

`projectLearnerKnowledge`（同文件 `:298`）把同一 `concept_id` 下**任意**一个 `active` 误区映射成整个知识点的 `state_label = "misconception"`。因此：

- 一个知识点有两个误区时，修复其中一个**不会**解除 `misconception` 标签（另一个仍 `active`）；两个都修复才解除。
- 掌握度 `mastery` 是独立累加的，不被误区状态覆盖；误区状态也不会被 `mastery` 覆盖。
- 重建后一致：`projection.ts` 的重置 + 重放是确定性的，测试 I28/I35 覆盖。

推荐侧（`recommendations.ts:137`）只看 `active`，所以 `repairing` 的误区不会继续被当作修复目标，但知识点标签仍是 `misconception`——这是一个**已知的语义粗糙点**，不是本轮引入的。

## 4. B2 隔离现状

| 检查 | 结论 | 证据 |
|---|---|---|
| 四种诊断是否都直接改误区状态 | **否** | `buildEvidenceFromAssessment` 明确不写 `misconception_id`（`evidence-adapter.ts:31` 注释 + 实现无该字段） |
| 普通事件是否含 `misconception_id` | **否**（自动路径）；**是**（工具路径，需显式关联） | `learner-tools.ts:217` 的 `record_learning_evidence` 允许传，但要求会话课程 + 权威解析器 |
| 专项诊断存在哪 | 会话记录 `attempts[].progress.assessment.diagnosis`，公开视图只暴露 verdict + 摘要 | `record-store.ts:155-205` |
| 现有隔离测试 | `diagnostic-persistence.test.ts` F03-13b 断言公开视图不含 `misconception_id` / `answer_sha256` / 指标 id | 未删除、未修改 |

**B3 允许改变的隔离条件**：普通评分证据可以携带一个**经资格校验的**专项摘要引用（方案 B），由专用迁移函数消费，而不是让 `result` 直接决定误区状态。

**必须保留的隔离条件**：

1. 普通评分结果永不单独决定目标误区是否修复。
2. 公开视图不暴露指标 id、组结构、answer hash。
3. 诊断失败不得静默丢弃（现有行为：整份评估失败）。
4. 手动状态优先于派生状态。

## 5. 开源机制审查（固定 commit）

### 5.1 OATutor — `66a4ed6d493ab374e39b75e28138802725642055`，MIT

| 机制 | 文件 | 行 | 输入 → 输出 | 我们已有 | 可借鉴 | 不适用 |
|---|---|---|---|---|---|---|
| BKT 掌握度更新 | `src/models/BKT/BKT-brain.js` | 1–14 | `model{probMastery,probSlip,probGuess,probTransit}`, `isCorrect` → 原地更新 `probMastery` | 无（我们用加权累加，不拟合概率） | **只更新一次/步**的思想：`Problem.js:734` 用 `firstAttempts[cardIndex]` 挡住重复计分 | 具体 BKT 公式：我们没有拟合的 slip/guess/transit |
| 提示惩罚 | `src/components/problem-layout/Problem.js` | 655–760 | `helpPenaltyPendingByStep` → `bktIsCorrect = helpPending ? false : isCorrect` | `hint_level` → evidence `kind` / 权重 | **延后惩罚**：打开提示先标记，提交时才降权；UI 仍显示真实对错 | 把「用了提示」一律记为错：我们的 `guided_recall` 保留部分权重 |
| 惩罚模式 | `src/util/helpPenaltyMode.js` | 12–19 | `Never / AnswerReveal / OnOpen` | 我们的三档 `hint_level` 已等价 | 三档语义：**答案揭示**单独一档，比「用了提示」更严 | 课程级配置开关：我们暂无课程配置面 |
| 选题 | `src/models/BKT/problem-select-heuristics/defaultHeuristic.js` | 3–18 | `probMastery < threshold(0.95)` 且未完成 → 最低掌握度者 | `review-eligibility.ts` + `recommendations.ts` | 用「未达阈值且未完成」过滤已完成题目 | 随机平局：我们按到期时间排序 |
| 正确性 vs 理解 | — | — | 只有 `isCorrect` 布尔 | B2 有四态 verdict | — | **没有**「正确但理由错」的概念：OATutor 无法区分 |

许可证：MIT，`Copyright (c) 2023 Zachary A. Pardos (@zpardos) - CAHL research lab`。代码可直接借鉴；本轮**不引入任何运行时依赖**。

### 5.2 pyBKT — `4906ea66cc5af74eebb633bf08c36f70da36f9cd`，MIT

| 机制 | 文件 | 行 | 内容 | 可借鉴 | 不适用 |
|---|---|---|---|---|---|
| 状态与观测分离 | `source-py/pyBKT/fit/predict_onestep.py` | 34–39 | `state_predictions`（潜在状态）与 `correct_emission_predictions`（观测）分开计算 | **同一思想**：我们的 verdict 是观测，误区 `status` 是状态 | — |
| 观测概率 | 同上 | 36 | `guess·P(未掌握) + (1-slip)·P(掌握)` | 猜测/失误是**两个独立参数**，不是「答对=掌握」 | 我们没有拟合值，不设 guess/slip |
| 状态推进 | 同上 | 41–74 | `predictions[:, t+1] = A · forward_messages[:, t]`，初始 `[1-prior, prior]` | 用**上一次的后验**推下一次先验，而不是从零重算 | 具体矩阵 A 需拟合 |
| 参数估计 | `fit/M_step.py` | 23–53 | `learns/forgets/guesses/slips` 由 EM 从数据估出，可用 `fixed` 覆盖 | 参数必须**由数据拟合或显式固定** | 我们没有训练集，禁止设常数 |
| 历史参与更新 | `fit/EM_fit.py`（forward pass） | — | 每条序列独立、按时间前向 | 序列内历史必须参与；跨学习者不得混用 | — |
| 是否提供掌握度持久化 | — | — | **不提供**：它是拟合/预测库，不存学生画像 | — | 不能当画像存储用 |

许可证：MIT，`Copyright (c) 2021 Computational Approaches to Human Learning (CAHL) Research`。

**结论**：pyBKT 给我们的是**概念约束**（状态≠观测、参数需拟合、历史前向），不是代码。任务书禁止引入未拟合参数，因此本轮不采用 BKT 运行时。

### 5.3 Oppia — `5586c05615d225597e0c956f178db2ce1aff2c1a`，Apache-2.0

| 机制 | 文件 | 行 | 内容 | 与我们的对应 |
|---|---|---|---|---|
| 误区是**教学内容**预定义 | `core/domain/skill_domain.py` | 443–510 | `Misconception{id,name,notes,feedback,must_be_addressed}` 挂在 Skill 上 | 我们的 B1 误区身份（`misconception_id` + 描述） |
| `must_be_addressed` | 同上 | 460–489 | 该误区是否必须在所有关联题中被处理 | 对应我们的 `required_correct_understanding` 组 |
| 题目与误区关联 | `core/domain/question_domain.py` | 284–352 | `linked_skill_ids` + `inapplicable_skill_misconception_ids` | 对应我们的 `repair_target` 绑定；`inapplicable` 我们没有 |
| 掌握度是**累加分数** | `core/controllers/skill_mastery.py` | 104–147 | 客户端提交 `mastery_change_per_skill`，服务端 `current + delta` 后夹到 `[0,1]` | 与我们的 `mastery` 累加最接近；**Oppia 信任客户端增量**，我们不信任 |
| 学习者是否记录「误区已修复」 | — | — | **没有**：误区是内容侧概念，学习进度按 skill 记分，不按 misconception 记状态 | 我们要做的 B3 状态推进**超出 Oppia 模型** |

许可证：Apache-2.0。可借鉴数据结构与命名；**不可**照搬「客户端提交增量」的信任模型。

### 5.4 辅助参考

未使用 CTAT / khan-exercises：前三个项目已能解释本轮所有具体问题（提示惩罚、状态/观测分离、误区作为内容 vs 学习者状态）。不做无边界的第三方调研。

## 6. 机制映射表（拟采用项）

| 拟采用 | 来源 | 解决的问题 | 我们当前缺口 | 许可 |
|---|---|---|---|---|
| 提示打开即标记、提交时降权 | OATutor `Problem.js:655-760` | 提示后正确被当成独立修复 | 已有 `hint_level`，但资格函数尚未把它用于状态推进 | MIT |
| 答案揭示单独一档 | OATutor `helpPenaltyMode.js:12-19` | 看答案后正确 | `hint_level === 3` 已存在 | MIT |
| 一步一更新，重复不计分 | OATutor `Problem.js:734` | 同题重复正确被累计 | 资格函数需按 `question_id + question_version` 去重 | MIT |
| 状态≠观测 | pyBKT `predict_onestep.py:34-39` | verdict 直接当状态 | 现有代码其实已分离（诊断 ≠ 画像），B3 要维持 | MIT |
| 参数需拟合，不设常数 | pyBKT `M_step.py:23-53` | 拍脑袋设阈值 | 我们用确定性规则，不设概率 | MIT |
| 误区作为内容定义 | Oppia `skill_domain.py:443-510` | 误区身份漂移 | B1 已解决 | Apache-2.0 |
| `must_be_addressed` | Oppia 同上 | 哪些误区必须处理 | 计划里的 `required` 组 | Apache-2.0 |
| **不采用**：BKT 公式与参数 | OATutor / pyBKT | — | 无拟合数据，禁止 | — |
| **不采用**：客户端提交掌握度增量 | Oppia `skill_mastery.py:104-147` | — | 不可信 | — |

## 7. 本轮未做的

- 未修改任何生产文件（`apps/learning-agent/src`、`electron` 零改动）。
- 未新增误区状态枚举；验证进度放在派生结构 `RepairCycle`。
- 未引入 BKT 运行时或任何新依赖。
