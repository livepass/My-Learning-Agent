# 四能力结论（R1.1-F / F5）

> 依据：`fold-closure.md`、`scenario-and-risk-results.md`、`assets/d02-full.json`、`assets/semantic-audit.json`、`assets/linked-counterfactual.json`，以及生产源码只读核对。零真实调用，生产代码零改动。
> 判定用语沿用 R1 任务书 §5：**READY** / **READY_WITH_RESTRICTIONS** / **BLOCKED**。四项分别评价，不合并。

## ① 专项证据记录 — **READY_WITH_RESTRICTIONS**

**结论**：可以把「哪次作答、在哪个冻结计划下、得到什么 verdict、用了多少提示」作为一条带身份的记录写进学习事件；但只能实时写，不能从归档回放。

**证据**：

- `machine.ts` 的折叠要求四元身份（`learner/course/concept/misconception`），`fold-defects.test.ts` 与 `property.test.ts` 的 P3 证明外来身份事件不改变结果（1,750 次）。
- 生产侧字段齐全：`types.ts:242-267` 的 `LearningEvidence` 带 `misconception_id`、`hint_level`、`course_id`、`evaluator_confidence`；`contracts.ts:246-263` 的 `validateDiagnosis` 已产出带 `attempt_id` / `answer_sha256` 的诊断。
- 字段覆盖：`metrics.ts` 的 `FIELD_COVERAGE` 显示生产可用 9/11，缺 **item 指纹** 与 **迁移证据**；归档只有 4/11，因此归档不能回放（`scenario-and-risk-results.md` §8）。

**生产前置条件**：

1. 诊断摘要与普通评分**分两条路径保存**（见 ③ 与 `b3-p1-implementation-plan.md` §1）。
2. 只存摘要：verdict、资格类别、`attempt_id`、课程、作答哈希；不存引文与指标明文。

## ② 自动进入 `repairing` — **READY_WITH_RESTRICTIONS**

**结论**：一次**合格独立**正确即可自动进入 `repairing`；有提示的正确、看答案、部分理解、证据不足都不推进。

**证据**：

- 迁移表 `b3-prototype.md` §4 与 `fold-defects.test.ts > D4`：`eligible_guided_positive` 不改状态，note 固定为 `guided positive: teaching progress, no state change`。
- `scenario-and-risk-results.md` §3：I01 → `repairing`；I02（有提示）→ `active`；I03（看答案）→ `active`；I08（缺提示快照）→ `active`。
- 真实数据回放 `risk-replay.json` J01：提示未知的真实正确观察全部停在 `active`——保守，不是缺陷。
- 结构属性：P4 证明插入一条合格独立正确永不降低状态（1,750 次）。

**生产前置条件**：

1. 资格函数必须拿到 `hint_level` 与 `answer_revealed`；`contracts.ts:72` 的 `captureHintSnapshot` 已有，但必须在评估时冻结进事件。
2. 不复用 `applyEvidenceToLinkedMisconception` 做误区状态推进：`state-engine.ts:264-295` 只看普通 evidence 的 result，`linked-counterfactual.json` 的 E03-1/E03-5/E03-6 已证明它会把无关错误记成目标误区错误。

## ③ 自动进入 `resolved` — **BLOCKED**

**结论**：机制上已可关闭（P2：两个不同 item 的合格独立正确），但生产上仍应保持人工确认。三个阻塞项中有一个（复核入口）在本轮被进一步证实为「不存在」。

**证据**：

- 机制：`fold-defects.test.ts > D3` 与 `property.test.ts > 显式生命周期`；I05/I10 → `resolved`。
- 残留风险：I20 两次**错误**的独立正确仍会关闭（`scenario-and-risk-results.md` §4）；`semantic-audit.md` §4 显示这两条假阳性的**观察本身语义成立**，错在「单条签名即可定论」，属于 B2 计划生成议题。
- 复核入口：`repair-target.ts:88-90` 的 `repairable()` 只接受 `active` / `repairing`，`:128` 对 `resolved` 直接返回 `not_repairable`；`recommendations.ts:133-138` 的 `activeMisconceptions()` 只筛 `status === "active"`。**因此一个被错误关闭的误区既不能生成验证题，也不会出现在推荐里**——状态一旦写错就是永久错误。这是本轮维持 BLOCKED 的直接依据。

### 可行性说明：系统建议已修复 + 人工确认（≤半页，未实现）

现有机制足以承载「建议—确认」，不需要新字段：

1. **服务端出建议**：折叠在 P2 下得到 `resolved` 时，不写状态，只产出 `{ proposed_status: "resolved", basis: "two distinct items", at_seq }`。
2. **人工确认**：复用现有 `PATCH /api/learner/profile/misconceptions/:miscId`（`server/routes/learner.ts:331-374`），带 `status: "resolved"` 时写 `manual.status = nextManualStamp(current)`（`:359`）。`ManualStamp.at_seq`（`types.ts:52-55`）记录的是**该编辑已观察到的账本水位**，正是折叠需要的 `at_seq`。
3. **确认后不被旧证据推翻**：`state-engine.ts:280-281` 的 `canChangeStatus = !stamp || eventSeq > stamp.at_seq` 已经实现「人工状态压制更早证据」。折叠侧对应 D2：任何生效的 `manual_status` 清空周期并以该事件为 `started_by`。
4. **仍需人工确认的原因**：确认动作把责任放在人身上，而 I20 类误判无法由状态机识别。建议文案必须写「系统观察到两次独立正确，是否确认已修复」，不能写成「已修复」。

缺口只有一个：`repair-target.ts` 的 `repairable()` 仍拒绝 `resolved`，因此确认后无法立刻生成复验题。若希望「确认 → 复验 → 再关闭」，需要把复核入口（④）一并打开。

## ④ 自动复现 / 重新激活 — **BLOCKED**

**结论**：负证据把 `resolved`/`stale` 拉回 `active` 在折叠里成立且受规则保护（`fold-defects.test.ts > D3` 最后一条：目标负证据仍可移动 `resolved`），但生产上没有可信的触发入口，因此不能自动执行。

**复核入口核查（任务书要求逐条给文件与行号）**：

| 检查项 | 文件:行 | 结果 |
|---|---|---|
| 已修复误区能否生成验证题 | `repair-target.ts:88-90`、`:128` | **否**：`repairable()` 只接受 `active`/`repairing`，`resolved` 返回 `not_repairable` |
| 已修复误区是否进入推荐 | `recommendations.ts:133-138` | **否**：`activeMisconceptions()` 只筛 `status === "active"` |
| 是否有概念级复习入口 | `review-eligibility.ts:29-38` | **有，但不是误区级**：`reviewableState()` 只看 `KnowledgeState` 的 `review_due_at`、`origin`、证据数，不读任何误区状态，也不会指名某个误区 |
| 该概念级入口能否改误区状态 | `recommendations.ts:188` | **否**：`review_due` 映射为 `{ action: "review", suggested_kind: "free_recall" }`，产出的是普通自由回忆题，不带 `repair_target` |

**结论**：生产里**不存在**针对 `resolved` 误区的复核入口。概念级 `review_due` 不能替代：它既不知道是哪条误区，产出的题也不会绑定该误区，答错后无法作为目标负证据。

**生产前置条件**：

1. 打开复核入口：允许对 `resolved`/`stale` 生成绑定目标的验证题（新增独立入口，或放宽 `repairable()` 并明确「复核」与「修复」两种意图）。
2. 负证据必须经资格函数：只有 `eligible_negative` 能重新激活；普通题的负证据不得触发（`linked-counterfactual.json` E03-5 证明现状会错误激活）。
3. 需要至少一次真实纵向数据验证：归档 48 条不是同一学习者的时间线（`scenario-and-risk-results.md` §6.1），J03 显示两条真实假阳性指向不同误区，无法配成同一误区的序列。

## 汇总

| 能力 | R1.1 | R1.1-F | 变化原因 |
|---|---|---|---|
| ① 记录证据 | READY_WITH_RESTRICTIONS | **READY_WITH_RESTRICTIONS** | 不变；D1 的 digest 覆盖与冻结让「记录」更可审计 |
| ② 自动 repairing | READY_WITH_RESTRICTIONS | **READY_WITH_RESTRICTIONS** | 收紧：有提示的正确不再推进（D4） |
| ③ 自动 resolved | BLOCKED | **BLOCKED** | 维持；复核入口经 `repair-target.ts:88-90` / `recommendations.ts:133-138` 逐行证实不存在 |
| ④ 自动重新激活 | BLOCKED | **BLOCKED** | 维持；入口核查表见上 |

**下一步（B3-P1）**：只释放 ① 与 ②。③ 以「系统建议 + 人工确认」的形式做（见可行性说明），④ 等待复核入口。不因为已经投入研发时间而放宽任何一项。
