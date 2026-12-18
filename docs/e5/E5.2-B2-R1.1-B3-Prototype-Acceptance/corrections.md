# 独立复核问题修正

> 基线 `8bfcc70`（= `8a47dd8` 的树）。每条先复述复核结论，再写独立确认与修正。
>
> **已由 R1.1-F 修正**：§「签名指标独立充分性」与 §「三条候选规则」中的数字已过时（删除指标而非翻为 `not_observed`、`min_two_members` 空效果）。见 [fold-closure.md](fold-closure.md) §F3。

## P0-01 D02 回归错误

**复核结论**：`audit.ts` 只在两个 Q_EN 案例上跑 D02；D05 只回归 D01 的 flipped。D02 从未全量回归。

**独立确认**：`scripts/e52-b3-readiness/audit.ts:317` 的 `for (const caseId of ["M_EN_01-Q_EN_02-A03", "M_EN_02-Q_EN_03-A04"])` 确认只有两个；`D05` 循环里只构造 `flipped`（D01 的规则），没有 `withAllSignatures`。结论成立。

**修正**：新增 `scripts/e52-b3-readiness/d02-full.ts`，对全部 47 条可用 E2 诊断跑三臂。

| 臂 | 正确数 | 与任务书预期 |
|---|---:|---|
| 原计划 | **43/47** | 43 ✓ |
| 仅 Q_EN_02 改 `all` | **42/47** | 42 ✓ |
| 全部签名组改 `all` | **41/47** | 41 ✓ |

三条变化样本与任务书完全一致：

| 样本 | 金标 | 原判 | all 臂 | 是否变正确 |
|---|---|---|---|---|
| `M_PR_01-Q_PR_02-A02` | misconception | misconception | **insufficient** | 否（从正确变错误） |
| `M_EN_01-Q_EN_02-A02` | misconception | misconception | **insufficient** | 否（从正确变错误） |
| `M_EN_01-Q_EN_02-A03` | correct | misconception | **partial** | 否（仍错，但不再是「明确误区」） |

**结论必须改写**：R1 写「D02 修复 1、引入 0」是**错的**。全量看是**修复 0、引入 2 条新错误**（两条原本判对的 misconception 被降为 insufficient）。任务书的预期复现成功，因此 `all` 臂的结论是：**禁止统一采用 `any→all`**。

### 签名指标独立充分性

> **已由 R1.1-F 修正**：下表把「移除该判定」实现成了从数组里删除，`qualifyDiagnosticJudgments` 会以 `MISSING_INDICATOR` 拒绝整份输出，`verdict_without` 因此全是 `null`；而 `null !== "misconception_present"` 让每一行都被当成「决定性」。正确做法是把该判定翻为 `not_observed` 再重新走阶梯。重算结果见 [fold-closure.md](fold-closure.md) §F3 与 `assets/d02-full.json`：决定性指标从 9 个降到 5 个，`mis_assign_creates_copy`、`mis_no_copy_needed`、`mis_swap_09`、`mis_symmetry_claim` 在正确方法下不再决定性。下表保留为历史记录。

逐签名组统计「该指标是组内唯一 supported 成员，且移除它会让 verdict 不再是 misconception_present」：

| 指标 | 决定性样本数 | 样本 |
|---|---:|---|
| `mis_recursive_copy` | 2 | `M_PY_02-Q_PY_03-A02/A03` |
| `mis_past_can_continue` | 2 | `M_EN_01-Q_EN_01-A02/A03` |
| `mis_assign_creates_copy` | 1 | `M_PY_01-Q_PY_02-A02` |
| `mis_no_copy_needed` | 1 | `M_PY_01-Q_PY_02-A02` |
| `mis_swap_09` | 1 | `M_PR_01-Q_PR_01-A02` |
| `mis_symmetry_claim` | 1 | `M_PR_01-Q_PR_01-A02` |
| `mis_equate_ppv_sensitivity` | 1 | `M_PR_01-Q_PR_02-A02` |
| `mis_equivalence` | 1 | `M_PR_02-Q_PR_03-A02` |
| `mis_perfect_with_yesterday` | 1 | `M_EN_01-Q_EN_02-A03` |

**认知含义**：这 9 个指标各自都能单条引文触发「明确误区」判定。多数是正确的（如 `mis_recursive_copy` 的 2 条金标确实是 misconception），但 `mis_perfect_with_yesterday` 的那 1 条是**自我纠正作答**，单条触发就是过度判定。

### 三条候选规则（均未采纳）

> **已由 R1.1-F 修正**：`min_two_members` 与 `all_signatures_min_two` 在 47 条样本上**改变 0 条**（`changed: []`），「修复 0、新错误 0」不是发现，是空规则；F3 已删除。只保留 `all_signatures`。见 [fold-closure.md](fold-closure.md) §F3。下表保留为历史记录。

| 规则 | 修复 | 新错误 | 说明 |
|---|---:|---:|---|
| 全部签名组 `all` | 0 | **2** | 把两条正确判定降为 insufficient |
| 单成员签名组改 `all` | 0 | 0 | 12 份计划中所有单成员签名组都未影响任何样本 |
| 两者合并 | 0 | **2** | 同上 |

标注：**候选假设，需新数据验证**。

**结论**：充分性组合属于 B2 计划生成的后续议题，**不阻塞 B3**。B3 的资格函数不依赖签名组的 `any/all`。

## P0-02 跨身份累计

**复核结论**：`MachineInput.observations` 没有身份字段，machine 默认输入已按身份过滤；`qualify.ts` 只校验单条记录字段非空。

**独立确认**：R1 `machine.ts` 的 `MachineInput` 只有 `misconception_id` / `concept_id` / `initial_status` / `observations`；`qualify.ts` 的 `AttemptContext` 带 `learner_id` / `course_id`，但只做 `if (!ctx.learner_id.trim())` 非空检查，不比对被更新的记录。结论成立。

**修正**：`machine.ts` 的 `deriveMisconceptionState(key, ledger, options)` 第一步即做四元键过滤，不匹配的事件进 `ignored` 并写明理由。测试 `identity filter` 三条覆盖 learner / course / 兄弟误区。

## P0-02 resolved 倒退

**复核结论**：允许 `initial_status: "resolved"` 搭配空 `initial_cycle`，下一次正确只凑满 1 条 → `repairing`。

**独立确认**：R1 `machine.ts:130` `let status = input.initial_status;`，`emptyCycle` 无正证据。传入 `resolved` + 一条正确 → `addPositive` 后 `cycle.level = 1` → P2 分支 `status = "repairing"`。结论成立。

**修正**：删除 `initial_status` / `initial_cycle` 输入。状态一律从创建（`active`）折叠。测试 `no seeded state` 两条断言：单条正确 → `repairing`；两条不同题 → `resolved`。

## P0-02 不同版本算两题

**复核结论**：`sameItem` 要求 `question_id` 与 `question_version` 都相同。

**独立确认**：R1 `qualify.ts:36-38` 确认。结论成立。

**修正**：引入 `item_key`。规则：同一 `question_id` 的任何版本是一个 item；不同 `question_id` 但规范化题干指纹相同也是同一 item；无指纹时 `null`，P2 的第二条 fail-closed。测试 `item identity` 四条。

**生产侧缺口**：`LearningQuestion` 没有题干指纹字段。`FIELD_COVERAGE` 把「item fingerprint」标为**生产不可用**，列为 B3 `resolved` 的前置条件。

## P0-02 看答案后变 repairing

**复核结论**：`answerRevealed` 归为 `eligible_guided_positive`，machine 据此把 `active` 改 `repairing`；生产 `evidence-adapter.ts` 把看过答案归为 `exposure`（权重 0）。

**独立确认**：R1 `qualify.ts:151-160` 确认；`evidence-adapter.ts:57-63` 确认 `answer_revealed || hint_level === 3 → kind = "exposure"`。结论成立。

**修正**：新增 `exposure` 资格类，`advances: false`。折叠中 `exposure` 不改状态。测试 `classifies a revealed answer as exposure` 与场景 I03（`unchanged` 约束）。

## P0-03 顺序依赖

**复核结论**：machine 按数组顺序处理，无 seq、无去重。

**独立确认**：R1 `machine.ts` 的 `for (const observation of input.observations)`，无排序。结论成立。

**修正**：

| 处理步骤 | 实现 |
|---|---|
| 1 身份过滤 | 四元键全等，否则 `ignored` |
| 2 幂等去重 | 同 `event_id` 同 payload 只计一次；不同 payload → `integrity_errors` + fail-closed |
| 3 attempt 去重 | 同 `attempt_id` 只认 `seq` 最小 |
| 4 撤销 | correction 移除被撤销事件，从头重折 |
| 5 排序 | 仅按 `seq`；数组顺序与 `occurred_at` 不参与 |
| 6 人工状态 | `manual_status.at_seq`，事件 `seq > at_seq` 才能覆盖 |

测试 `idempotence and ordering` 五条 + `corrections` 两条 + `manual status` 两条。

## P0-04 场景

**复核结论**：14 个场景 `constraints: []`；I30 两次 attempt 都用默认 `learner_1`。

**独立确认**：`grep -c "constraints: \[\]"` = 14；`scenarios.ts:378-384` 的 I30 两次 `positive()` 都未传 `key`。结论成立。

**修正**：

- 35 个场景**每个至少 1 条**机器可检约束（测试 `gives every scenario at least one machine-checkable constraint`）。
- I30 的第二个 attempt 用 `key({ learner_id: "learner_2" })`。
- I31 的第二个 attempt 用 `key({ course_id: "course_other" })`。
- I29 的第三个 attempt 用兄弟误区键。
- 全部 35 场景 × 4 策略，**非豁免约束违反 0 次**。

## P0-05 P0-linked 两套实现

**复核结论**：`machine.ts` 的 P0-linked 是手写模拟，`linked-counterfactual.ts` 调用生产函数。

**独立确认**：R1 `machine.ts` 的 `if (input.policy === "P0-linked")` 分支手写 `status = "repairing"` 等；`linked-counterfactual.ts` 调 `applyEvidenceToLinkedMisconception`。结论成立。

**修正**：删除 machine 中的 P0-linked 分支。P0-linked 一律在 `linked-counterfactual.ts` 中把观测转成 `LearningEvidence`、调用生产函数、按 `seq` 顺序执行。

重跑 8 组，结果与独立复核一致：

| 案例 | 初始 | P0-current | P0-linked（生产函数） |
|---|---|---|---|
| E03-1 普通正确但专项有误区 | active | active | **repairing** |
| E03-2 普通错误但专项正确 | active | active | active |
| E03-3 普通部分但专项不足 | active | active | active |
| E03-4 提示后普通正确 | active | active | active |
| E03-5 已修复后无关错误 | resolved | resolved | **active** |
| E03-6 已修复后普通正确 | resolved | resolved | **repairing** |
| E03-7 同知识点两个误区 | active | active | repairing（另一个不动） |
| E03-8 手动状态后重放旧证据 | resolved | resolved | **repairing** |

这三条（E03-1、E03-5、E03-6）就是「为什么不能复用普通 evidence 关联」的证据：

1. 生产规则只能到 `repairing`，**永远到不了 `resolved`**。
2. 已修复记录被无关错误拉回 `active`。
3. 手动设为 `resolved` 后，旧证据仍能把它改成 `repairing`（`at_seq: 0` 低于证据 seq）。

## P1-02 reset 与 cycle 相同

**复核结论**：`applyNegative()` 中 reset 和 cycle 执行路径完全相同，只有 note 不同。

**独立确认**：R1 `machine.ts:113-118` 确认。结论成立。

**修正**：合并为 `cycle`。`cumulative` 保留为不安全对照（负证据时保留已累计正证据）。测试 `reset and cycle are one behaviour` 逐场景比较。

## P2-01 峰值数字

**复核结论**：`final-decision.md:106` 写「峰值 218,896」，应为 224,150（`call_00154`）。

**独立确认**：按账本顺序逐笔累加 `settled ?? reserved`，**在途占用峰值** 224,150 @ `call_00154`；结算后累计峰值 218,896 @ `call_00156`。复核结论正确：224,150 是「占用峰值」（预留 + 已结算），218,896 是「最终累计」。

**修正**：R1 `final-decision.md` 不改正文，在文件顶部加勘误指引（见 W8）。本轮 `corrections.md` 记录正确数字：

| 指标 | 值 |
|---|---:|
| 在途占用峰值 | **224,150**（`call_00154`） |
| 结算后累计峰值 | 218,896（`call_00156`） |
| 批准上限 | 796,621 |

## 未修正 / 保留的局限

- 生产题目没有内容指纹：`item_key` 只能由调用方提供或为 `null`。P2 的第二条在无指纹时 fail-closed。
- 迁移证据仍不可获得：P3 不可产生。
- 归档缺 learner / course / hint / seq：风险回放的多步序列只能是合成。
- 两条真实假阳性指向不同误区，无法配成同一误区的 P2 序列（J03）。
