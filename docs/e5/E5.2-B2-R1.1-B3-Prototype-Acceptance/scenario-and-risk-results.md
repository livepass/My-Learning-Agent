# 场景、风险回放与策略指标

> 数据：`assets/scenario-results.json`（35 场景）、`assets/policy-metrics.json`、`assets/risk-replay.json`、`assets/linked-counterfactual.json`。测试：`scripts/e52-b3-readiness/__tests__/readiness.test.ts`（51 用例）+ `fold-defects.test.ts`（18）+ `property.test.ts`（9）。
>
> **已由 R1.1-F 修正**：§2 的终态分布、§3 的 I02 一行随 D4（有提示的正确不改变状态）更新；§5 指标未变。修正依据见 [fold-closure.md](fold-closure.md)。

## 1. 约束先固定

35 个场景各至少 1 条机器可检约束，在运行任何策略前写定。35 × 4 策略 = 140 次运行，**非豁免约束违反 0 次**。P1 是显式豁免的不安全对照。

## 2. 四策略

| 策略 | 规则 | 能关闭 | 主要风险 |
|---|---|---|---|
| P0-current | B2 隔离，诊断不改状态 | 否 | 永远无法自动修复 |
| P1 | 一次独立正确即关闭（对照） | 是 | 6 次单次关闭、2 次有负证据仍关闭 |
| **P2** | 两次不同 item 的独立正确 | 是 | 两次**错误**的独立正确仍会关闭（I20） |
| P3 | P2 + 可信迁移 | 否（无迁移源） | 当前不可生产 |

35 场景终态分布：

| 策略 | active | repairing | resolved | stale |
|---|---:|---:|---:|---:|
| P0-current | 34 | 0 | 0 | 1 |
| P1 | 11 | 0 | 24 | 0 |
| P2 | 11 | 17 | 7 | 0 |
| P3 | 11 | 24 | 0 | 0 |

（R1.1-F / D4 后：I02 从 `repairing` 回到 `active`，P1 因此少一个 `repairing`，P2/P3 各少一个。）

## 3. 关键场景

| 场景 | 内容 | P0-current | P1 | **P2** | P3 |
|---|---|---|---|---|---|
| I01 | 单次独立正确 | active | resolved ❌ | **repairing** | repairing |
| I02 | 明确误区后提示正确 | active | active | **active** | active |
| I03 | 看完整答案后正确 | active | active | **active** | active |
| I04 | 同一题两个版本都正确 | active | resolved ❌ | **repairing** | repairing |
| I05 | 两道不同题独立正确 | active | resolved | **resolved** | repairing |
| I07 | 不同题 ID、内容相同（同指纹） | active | resolved ❌ | **repairing** | repairing |
| I08 | 缺提示记录 | active | active | **active** | active |
| I11 | 普通正确但明确目标误区 | active | active | **active** | active |
| I16 | 正-负-正 | active | resolved ❌ | **repairing** | repairing |
| I20 | 两次同类型假阳性 | active | resolved | **resolved** ⚠ | repairing |
| I25 | 乱序到达（seq 决定顺序） | active | resolved ❌ | **repairing** | repairing |
| I26 | 人工状态覆盖旧证据 | active | active | **active** | active |
| I28 | 撤销后重折 | active | resolved ❌ | **repairing** | repairing |
| I30 | 不同学习者相似题目 | active | resolved ❌ | **repairing** | repairing |
| I31 | 不同课程相同知识点 | active | resolved ❌ | **repairing** | repairing |
| I32 | 已修复后无关知识错误 | active | resolved | **resolved** | repairing |
| I33 | 已修复后目标误区证据 | active | active | **active** | active |
| I34 | stale 收到目标负证据 | stale | active | **active** | active |

❌ = P1 违反安全约束（显式豁免）。⚠ = P2 残留风险。

**I03 与旧版的关键差别**：R1 把「看答案后正确」归为 guided positive，`active` 会被改成 `repairing`。本轮归为 `exposure`，状态不变——与生产 `evidence-adapter.ts` 一致。

**I02 与 R1.1 的差别（R1.1-F / D4）**：R1.1 让有提示的正确把 `active` 改成 `repairing`。这把「老师带着做对了」记成了「独立修复」，与 `repairing` 的进入条件（合格独立正确）不一致。本轮起有提示的正确只记教学进展，I02 终态为 `active`。

**I30 / I31 的修复**：R1 的 I30 两次 attempt 都是 `learner_1`，测的不是「不同学习者」。本轮第二个 attempt 用 `learner_2`，事件被身份过滤忽略，P2 停在 `repairing`。

**I04 / I07 的修复**：R1 的 `sameItem` 要求版本也相同，两个版本会被当两题。本轮同一 `question_id` 的任何版本、以及同指纹的不同题都是同一 item。

## 4. P2 的残留风险（不粉饰）

**I20**：两次错误的正向观察落在不同 item 上，P2 会关闭。机器的每一步都对——资格通过、两次独立、不同 item、无负证据。**错的是输入。** 约束 `p2_resolves_on_two_wrong_positives` 把这一事实写进测试，防止后续报告声称 P2 免疫重复误读。

**I07**：若没有内容指纹，同源题目无法识别。原型在有指纹时正确合并，无指纹时 P2 fail-closed。

## 5. 指标

分母：35 个合成场景。数据类型：**合成**。

| 指标 | P0-current | P1 | **P2** | P3 |
|---|---:|---:|---:|---:|
| 约束违反 | 0 | 0（豁免） | **0** | 0 |
| 单次正确导致关闭 | 0 | **6** | **0** | 0 |
| 提示/答案揭示导致关闭 | 0 | 0 | **0** | 0 |
| 存在负证据仍关闭 | 0 | **2** | **0** | 0 |
| 无关错误导致重新激活 | 0 | 0 | **0** | 0 |
| 合格修复序列成功关闭 | 0 | 2 | **2** | 0 |
| 合格修复序列无法关闭 | 2 | 0 | **0** | 2 |
| 平均关闭所需诊断数 | — | 1.86 | **2.2** | — |
| 重放确定性 | ✓ | ✓ | ✓ | ✓ |

P0 安全但不可用；P1 可用但不安全；**P2 在两者之间**：0 次安全违反、2/2 合格序列关闭。

## 6. 真实错误回放

### 6.1 真实 / 合成

| 项 | 来源 | 状态 |
|---|---|---|
| verdict、misconception_id、question_id、gold | 归档正式运行 | **真实** |
| learner_id、course、hint 快照、作答顺序、历史 | 归档中不存在 | **未知** |
| 多步序列 | 人工构造 | **合成** |

归档 48 条样本不是同一学习者的时间线。

### 6.2 J01：真实单次，提示未知

5 条有 verdict 的真实错误，提示快照未知（`hint: null`）：

| 样本 | verdict | 折叠结果 | 策略 |
|---|---|---|---|
| 两条高风险假阳性 | correct | **active** | 全部 active |
| `M_EN_01-Q_EN_02-A03` | misconception | active（负证据，active 起点不变） | 全部 active |
| `M_EN_02-Q_EN_03-A04` | partial | active | 全部 active |

**结论**：提示未知的正向观察不推进。这是诚实的保守结果，不是缺陷。

### 6.3 J01b：假设独立（合成）

| 样本 | 资格 | P0-current | P1 | **P2** | P3 |
|---|---|---|---|---|---|
| 两条假阳性 + `M_PY_01-Q_PY_01-A03` | independent positive | active | **resolved** | repairing | repairing |

单次假阳性在 P2 下只到 `repairing`，不关闭。

### 6.4 J02：真实诊断作为合成序列的一步

序列：合成独立正确 A → 真实诊断 → 合成独立正确 B。

| 真实步骤 | 提示 | 模式 | P2 |
|---|---|---|---|
| 真实假阳性 | 未知（不计） | cumulative / cycle | **resolved** |
| 真实假阳性 | 假设独立（合成） | cumulative / cycle | **resolved** |
| 真实**负证据** | 未知 | cumulative | **resolved**（错误） |
| 真实**负证据** | 未知 | **cycle** | **repairing**（正确） |

**关键对比**：真实负证据在 `cumulative` 下被忽略，P2 仍关闭；在 `cycle` 下周期重启，P2 不关闭。这直接支持 `cycle`。

### 6.5 J03：两条真实假阳性无法构成 P2 序列

它们指向**不同误区**（M_PY_01 与 M_PR_01）。配成一对就是跨误区关联。归档无法提供「同一误区的两次真实观察」，因此**任何 P2 序列都只能是合成的**。

## 7. P0-linked：生产函数实测

`applyEvidenceToLinkedMisconception` 的 8 组结果见 `corrections.md` P0-05。三条关键：

- E03-1：普通正确 + 专项有误区 → 生产规则给 `repairing`（只看普通 evidence，不看诊断）。
- E03-5：已修复 + 无关错误 → **active**（无关错误被当成目标误区错误）。
- E03-6：已修复 + 普通正确 → **repairing**（永远回不到 resolved，反而倒退）。

手动状态：`at_seq: 20` 的证据（seq 10）被压制；`at_seq: 10` 的证据（seq 11）生效。

## 8. 字段覆盖

生产可用 9/11；**缺 item 指纹与迁移证据**。归档只有 4/11。因此：B3 只能实时写入，不能从归档回放。
