# 折叠缺陷收口（R1.1-F / D1–D4）与结构属性

> 代码：`scripts/e52-b3-readiness/machine.ts`、`ledger-fixture.ts`。测试：`__tests__/fold-defects.test.ts`（18）、`__tests__/property.test.ts`（9）。零真实调用。

## 1. 四个缺陷的实测对比

每条都是「先写失败测试 → 再改代码」。下表是改前 / 改后同一条探针的输出。

| 缺陷 | 探针 | 改前 | 改后 |
|---|---|---|---|
| D1 完整性与冻结 | 同 id 不同 payload @seq2，随后 seq3 再来一条合格独立正确 | `fail_closed=false`；seq3 照常折叠 → `resolved` | `fail_closed=true`；状态冻结在 seq1 的 `repairing`；seq3 进 `ignored`，理由 `fail-closed after integrity error at seq 2` |
| D1 摘要覆盖 | 同 id、同 verdict/item/hint，但 `question_id` 不同 | digest 相同 → 视为同一事件，静默丢弃 | digest 不同 → `DUPLICATE_ID_DIFFERENT_PAYLOAD`，冻结 |
| D2 人工状态 | `resolved` 后人工置 `stale`，再来一条合格独立正确 | 旧周期保留（level=2）→ 直接 `resolved` | 周期清空、`started_by` = 人工事件 → `repairing`，level=1 |
| D3 resolved 稳定 | `resolved` 后再来一条合格独立正确 | P1 下 note 为「resolved」，P2 下重新走「two distinct items → resolved」，语义未区分确认与推进 | 状态不变，step 记为 `confirmation: independent positive after resolution, status unchanged` |
| D4 有提示的正确 | `active` + hint=2 的正确 | `repairing` | `active`，step note 为 `guided positive: teaching progress, no state change` |

D3 的改前状态其实已经是 `resolved`（P2 的第二条正证据不会再改变它），缺陷在于**没有任何地方禁止它改变**：`resolved` 只被「恰好不会再触发」保护，而不是被规则保护。改后 `resolved` 的转移集合被显式限定为 `{eligible_negative, manual_status}`，并有测试 `only a negative or a manual status may move resolved` 锁住。

D4 的依据：`repairing` 的进入条件在迁移表中定义为「合格独立正确」。有提示的正确不属于独立证据，把它记成 `repairing` 会让「老师带着做对」看起来像「独立修复」。D4 把进入条件统一，I02 的期望随之从 `repairing` 改为 `active`。

## 2. 结构属性（固定种子手写 PRNG，无新依赖）

`mulberry32`，种子 `0x5eed1f + k`，**每个属性 35 场景 × 50 次 = 1750 次**：

| 属性 | 断言 | 次数 | 结果 |
|---|---|---:|---|
| P1 排列不变 | 打乱数组顺序，`status / cycle.level / fail_closed` 不变 | 1750 | 通过 |
| P2 重复注入幂等 | 同一事件在**更晚位置**重放，结果不变 | 1750 | 通过 |
| P2b 更早副本 | 副本插在原件之前时，结果与数组顺序无关（最早 `seq` 胜出） | 1750 | 通过 |
| P3 外来身份 | 插入另一 learner / course / concept / misconception 的事件，结果不变 | 1750 | 通过 |
| P4 单调性 | 任意位置插入一条新 item 的合格独立正确，状态等级不下降（`stale` 只允许变 `repairing`/`resolved`） | 1750 | 通过 |
| P5 前缀等价 | 对任一前缀 k，`fold(prefix k)` 等于完整折叠第 k 步后的状态 | 1750 | 通过 |

合计 10,500 次属性运行 + 3 条显式生命周期用例（`resolved → stale → 一次正确`、`人工 resolved 后一次正确`、`人工 resolved 后目标负证据`），断言**中间每一步**，不只看终态。

两处需要在测试里写清楚的语义（不是放宽断言，而是把「前缀」「重放」定义准确）：

1. **重放 vs 前插**：`seq` 是唯一的顺序权威，因此把一个事件复制到**更早**的位置确实改写了历史顺序，不是「同一账本的又一次写入」。P2 只断言「更晚位置的重放不变」；前插另立 P2b，断言「最早副本胜出、且与数组顺序无关」。
2. **前缀取自修正后序列**：`correction` 是追溯性的（移除被撤销事件后从头重折）。若前缀直接截断原始数组，会出现「前缀里还没有那条 correction」的情形——那问的是「如果当初没撤销」，是另一本账。P5 因此在**有效序列**（撤销已应用）上取前缀。

## 3. F3：签名充分性重算

**方法修正**：R1.1 的「撤回某条判定」是从数组里删掉它。`qualifyDiagnosticJudgments`（`diagnostic-derive.ts:292-298`）要求覆盖计划里的全部指标，缺一条即 `MISSING_INDICATOR` 拒绝整份输出，所以 `verdict_without` 在每一行都是 `null`；而 `null !== "misconception_present"` 恒真，于是**每一条**都显得「决定性」。F3 改为把该判定翻成 `not_observed`（无 form、无引文），重新走 `evaluateDiagnosis`。

**重算结果**（47 条有效诊断，0 条排除）：

| 指标 | 决定性样本数 | 样本 |
|---|---:|---|
| `mis_past_can_continue` | 2 | `M_EN_01-Q_EN_01-A02/A03` |
| `mis_recursive_copy` | 1 | `M_PY_02-Q_PY_03-A03` |
| `mis_equate_ppv_sensitivity` | 1 | `M_PR_01-Q_PR_02-A02` |
| `mis_equivalence` | 1 | `M_PR_02-Q_PR_03-A02` |
| `mis_perfect_with_yesterday` | 1 | `M_EN_01-Q_EN_02-A03` |

R1.1 列的 9 个指标里，`mis_assign_creates_copy`、`mis_no_copy_needed`、`mis_swap_09`、`mis_symmetry_claim` 在正确方法下不再决定性（同一签名组里还有别的 supported 成员，翻掉一条组仍成立）。**结论方向不变**：`mis_perfect_with_yesterday` 那一条是自我纠正作答，单条触发仍是过度判定。

**候选规则**：`min_two_members` 与 `all_signatures_min_two` 在 47 条上改变 0 条，属于空规则，已删除。只保留 `all_signatures`：修复 0、新错误 2（`M_PR_01-Q_PR_02-A02`、`M_EN_01-Q_EN_02-A02` 从正确降为 `insufficient`），标注为「候选假设，需新数据」。

**分母统一**：`43/48（有效诊断 47）`。此前「43/47」与「43/48」在文档间混用。

**CLI**：`d02-full.ts` 改为 `--out <dir>`，与 `run-all.ts` 一致；裸位置参数不再被当作输出目录。

## 4. 与生产 `projection.ts` 的一致性

生产投影同样是「重置为 active → 按 seq 重放 → 让位于人工状态」。本轮新增的两条规则（D1 冻结、D2 清周期）在生产里尚无对应物：

- 生产没有 `payload_digest`，因此没有「同 id 不同内容」的检测；
- 生产 `manual_status` 通过 `ManualStamp.at_seq` 压制更早证据，但不重开周期——因为生产没有周期概念。

F6 的实现草案把这两条列为「新增」项，而不是「迁移已有逻辑」。
