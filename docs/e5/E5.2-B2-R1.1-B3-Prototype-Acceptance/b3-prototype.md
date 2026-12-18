# B3 离线原型：折叠设计、资格契约与迁移表

> 代码：`scripts/e52-b3-readiness/{machine,qualify,ledger-fixture,types}.ts`。不接生产，不改生产代码。
>
> **已由 R1.1-F 修正**：§2 的失败处理、§3 的 guided positive 一行、§4 的迁移表随 D1–D4 更新。修正依据见 [fold-closure.md](fold-closure.md)。

## 1. 核心设计：状态是对账本的纯折叠

```ts
deriveMisconceptionState(
  key: MisconceptionKey,          // { learner_id, course_id, concept_id, misconception_id }
  ledger: B3LedgerEvent[],
  opts: { policy, mode?, itemFingerprint? },
): DerivedState
```

输出：`status`、`cycle`、`steps`、`ignored`、`integrity_errors`、`fail_closed`、`rule`。

**没有 `initial_status`，也没有 `initial_cycle`。** 状态从误区创建（视为 `active`）开始，对完整历史折叠。这与生产 `rebuild-profile` 的语义一致：重建时先重置为 `active` 再重放。因此「`resolved` 却没有历史」在结构上不可能出现。

## 2. 处理顺序

| 步骤 | 规则 | 不满足时 |
|---|---|---|
| 1 身份过滤 | 四元键完全相等 | 进 `ignored`，写明不匹配的键 |
| 2 幂等去重 | 同 `event_id` 同 `payload_digest` 只计一次 | 同 id 不同 digest → `integrity_errors`，该 key fail-closed |
| 3 attempt 去重 | 同 `attempt_id` 只认 `seq` 最小 | 其余进 `ignored` |
| 4 撤销 | `correction` 移除 `revokes_event_id`，**从头重折** | 引用了不存在的事件 → `integrity_errors` |
| 5 排序 | 仅按 `seq` 升序 | `occurred_at` 只用于展示，不参与排序 |
| 6 人工状态 | `manual_status.at_seq`；事件 `seq > at_seq` 才可覆盖 | 事件被 `ignored`，理由为人工状态已观察 |

每一步都记录，不静默丢弃。

**R1.1-F（D1）失败即冻结**：任一条 `DUPLICATE_ID_DIFFERENT_PAYLOAD` 或 `CORRECTION_UNKNOWN_EVENT` 都让 `fail_closed = true`。状态停在**第一个错误 seq 之前**推导出的值；该 seq 及其后所有事件一律进 `ignored`，理由固定为 `fail-closed after integrity error at seq N`；错误 seq 之后的 correction 也不再应用（否则等于改写已拒绝推进的历史）。`payload_digest` 覆盖 `key / attempt_id / question_id / question_version / verdict / hint / item_key`，此前只覆盖后三项中的三项，指向不同题目或不同身份键的同 id 事件会被误判为同一事件。

**R1.1-F（D2）人工状态重开周期**：任何生效的 `manual_status` 清空周期，并把该人工事件记为 `started_by`。因此 `resolved → stale → 一次正确` 只得到 `repairing`（新周期第 1 条），需要再一条不同 item 才回到 `resolved`；此前旧周期被保留，一次正确就能把它推回 `resolved`。

## 3. 资格契约

`qualifyMisconceptionEvidence({ key, question_id, question_version, attempt_id, hint, diagnosis, item_key, duplicate_of? })`

八类输出：

| 类 | 含义 | 推进周期 |
|---|---|---|
| `eligible_independent_positive` | 无提示、未看答案、计划绑定 | 是（第二条不同 item 才 resolved） |
| `eligible_guided_positive` | 提示 1–2 级 | **否**（只记教学进展；R1.1-F / D4 修正，此前为「只到 repairing」） |
| `eligible_negative` | 目标误区 | 重启周期 → `active` |
| `exposure` | 看过答案（`answer_revealed` 或 hint=3） | **否**（生产权重 0） |
| `partial` | 部分理解 | 否（暂停，不清空） |
| `insufficient` | 证据不足 / 无提示快照 | 否 |
| `conflicting` | 实质冲突或未解决矛盾 | 否 |
| `invalid` | 身份 / 绑定 / 撤销问题 | 否 |

判定顺序：身份 → 撤销 → 计划绑定（题目+目标）→ 冲突 → verdict 分类 → 负证据（不看提示）→ 提示快照 → exposure → guided → 重复提交 → 独立正证据。

## 4. 迁移表（P2）

| 当前状态 | 输入 | 结果 |
|---|---|---|
| `active` | 合格独立正确（hint=0、未看答案、计划绑定） | `repairing`，周期第 1 条 |
| `repairing` | 本周期另一 `item_key` 的合格独立正确 | `resolved`（P2） |
| `resolved` | 合格独立正确 | 保持 `resolved`（**确认**；R1.1-F / D3 起该步的 note 明写 confirmation，周期可追加但状态不动） |
| 任意 | `eligible_negative` | `active`，关闭周期 |
| 任意 | `partial` / `insufficient` / `conflicting` / `invalid` | 不变 |
| 任意 | 有提示的正确 | 不变（只记教学进展；R1.1-F / D4） |
| 任意 | `exposure` | 不变 |
| 任意 | `manual_status` | 设为该状态，**清空周期**，`started_by` = 该人工事件（R1.1-F / D2） |
| `stale`（仅人工产生） | `seq > at_seq` 的合格负证据 | `active` |
| `stale` | 合格独立正确 | `repairing`（新周期） |

`resolved` 只能被 `eligible_negative` 或人工状态改变；其他任何事件（含合格独立正确）都不移动它（R1.1-F / D3）。`repairing` 的进入条件统一为「合格独立正确」，不再包含有提示的正确（R1.1-F / D4）。

`ordinary result` 在任何情况下都不推进误区：资格函数只读诊断，不读普通评分。

## 5. item_key：题目身份

| 情形 | item_key |
|---|---|
| 同一 `question_id`，不同版本 | 同一 item（`q:<question_id>`） |
| 不同 `question_id`，题干指纹相同 | 同一 item（`stem:<hash>`） |
| 无指纹 | `null` |

**无指纹时**：第一条正证据计入周期（状态从 `active` 变 `repairing`），第二条**不**计入（无法证明不同 item），因此 P2 fail-closed。

**生产缺口**：`LearningQuestion` 没有题干指纹字段。原型用 `item_key` 模拟；报告把「生产题目内容指纹」列为 B3 `resolved` 的前置条件。

## 6. 身份来源（`course_id` 从哪来）

生产 `Misconception` 记录**没有 `course_id`**（`types.ts:120-145`）。课程归属来自：

1. `MisconceptionRepairTarget.course_id`（冻结在验证题上，`types.ts:159-172`）；
2. 误区来源事件的 `evidence.course_id`（`types.ts:250`）。

原型按「目标或来源事件的课程」建模 `MisconceptionKey.course_id`，资格函数比对事件与 key 的课程。生产实现必须从这两处之一解析，不能从会话推断。

## 7. cycle 合并与 cumulative 对照

`reset` 与 `cycle` 的行为在 R1 完全相同（只有 note 字符串不同）。本轮合并为 `cycle`：

- 目标误区证据出现后，此前的正确不再累计。
- `partial` / `insufficient` 暂停周期但不清空。

`cumulative` 保留为**不安全对照**：负证据出现时保留已累计的正证据。测试 `reset and cycle are one behaviour` 逐场景比较，只有含负证据的场景才会不同。

## 8. P3 不可产生

`p3Producible()` 恒为 `{ producible: false }`。原因：没有字段表达迁移距离或机制等价。P3 折叠永远不会产出 `resolved`（测试覆盖 35 个场景）。
