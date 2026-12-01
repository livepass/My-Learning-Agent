# E5.2-B0 重建与 correction 回归

日期：2026-12-01
文件：`memory/learner/misconception-identity.store.test.ts`（R01–R09）
另：A19-Final / A20-F1–F5 在 `e52-a-final-verification.test.ts` 中继续运行

---

## 1. A19/A20 既有结论

| 编号 | 结论 | 本轮状态 |
|---|---|---|
| A19F | 真实 correction 把有效证据改为 `unknown` 后，`repairing → active` | 保持通过（R05 再次验证） |
| A20-F1–F4 | 持久化重建前后业务字段一致；人工 `resolved` 保留 | 保持通过 |
| A20-F5 | 无账本来源的 derived 掌握度会被重建重写（独立缺陷） | 仍登记，未修 |

`A20-F5` 与身份无关：身份修复不改变掌握度基线，也不触碰 `resetDerivedFields`。本轮所有身份实验使用**有合法账本来源**的夹具，避免用该缺陷干扰结论。

## 2. B0-R01–R09 实际结果

| 编号 | 实验 | 结果 |
|---|---|---|
| R01 | 新建 v2 记录后重建 | ID、概念、`evidence_ids` 不变 |
| R02 | 两概念同描述后重建 | 仍 2 条，未重新合并 |
| R03 | 旧 ID 记录重建 | 仍为 `misc_old` |
| R04 | 新旧混合重建 | 每条记录的 `(id, concept, description)` 前后完全一致 |
| R05 | 关联证据 correction | `repairing → active`；重建后仍 `active` |
| R06 | 人工状态重建 | `resolved` + `manual.status` 保留 |
| R07 | 连续两次重建 | 记录数不变 |
| R08 | 历史归并事件重放 | 旧记录 `evidence_ids` 仍为 `["evt_from_b"]`，不被追加；`concept_b` 只有 1 条；第二次重建不增长 |
| R09 | 新进程读取 | 子进程 `loadProfile` 返回同一 ID、概念与 `evidence_ids` |

比较字段覆盖任务要求的全部业务字段：`misconception_id`、`concept_id`、`description`、`status`、`severity`、`confidence`、`first_seen_at`、`last_seen_at`、`evidence_ids`、`repair_strategy`、`manual.status`，以及知识状态的 `active_misconception_ids`（由 `projectLearnerKnowledge` 派生，随状态一致）。

## 3. 重建语义（与历史兼容的交叉点）

```text
重建不做身份迁移：
  - 不重命名 misc_*
  - 不删除旧记录
  - 不把旧事件改挂到新记录

重建会按当前规则重放候选事件：
  - 同概念 + 同描述 → 命中已有记录（旧或新）
  - 其他概念的同描述事件 → 首次重放时为本概念补建一条记录
  - 之后再重放 → 命中该记录，不再增长（R08）
```

因此 R08 的“不扩大污染”含义是：旧记录不再接收他概念事件；而不是“历史归并会自动消失”。

## 4. 持久化身份快照（脱敏）

R09 由子进程读取 `profile.json`，断言与当前进程一致。导出字段仅：

```text
misconception_id / concept_id / description / evidence_ids
```

不含学习者姓名、路径或原始对话。

## 5. 未覆盖

- 多归档段（segment rotation）下的身份重建：由既有 `rebuild-profile.test.ts` 覆盖，本轮未重复构造；
- correction 链（`supersedes` 多级）与身份的组合；
- A20-F5 的修复（明确不在本轮范围）。
