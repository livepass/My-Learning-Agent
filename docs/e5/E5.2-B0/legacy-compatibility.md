# E5.2-B0 历史兼容

日期：2026-12-01
原则：**不改写历史，只决定“新事件能不能写入旧记录”**

---

## 1. 旧 ID 保留机制

历史记录（`misc_*`，无 `misc_v2_` 前缀）在本轮**没有任何重命名、迁移或批量修复**：

- `auto-profile` 命中“同概念 + 同规范化描述”的旧记录时，直接复用旧 ID，只追加事件 ID 与 `last_seen_at`；
- 不会同时创建一条内容相同的 `misc_v2_*`（L01/L07）；
- 重建（`rebuildLearnerProjection`）只重放投影，不改 `misconception_id`（L03/R03）。

旧记录被引用的位置（本轮均未改动）：

```text
LearningEvidence.misconception_id
KnowledgeState.active_misconception_ids
Misconception.evidence_ids
事件账本中的 derived_signals.misconception_candidates
manual.status / severity / repair_strategy
```

## 2. 唯一合法历史身份的解析

```text
同 concept + 同规范化描述，且只有 1 条   → resolved，复用旧 ID
同 concept + 同规范化描述，但 ≥2 条      → ambiguous，跳过（不猜）
无同 concept 记录，只有其他 concept 同描述 → not_found（foreign 非空）→ 新建 v2
```

## 3. 不同知识点出现相同历史描述

```text
已有：concept_a + D + misc_old
新事件：concept_b + D
→ 新建 misc_v2_<hash(concept_b, D)>，事件只挂到新记录
→ misc_old 的 concept_id 与 evidence_ids 保持不变
```

这是 ID02/ID03/ID08 的修复方式：不是拆分旧记录，而是**不再把新事件写进别人的记录**。

## 4. 历史身份歧义

| 情况 | 处理 | 证据 |
|---|---|---|
| 同一 ID 出现在多个 concept | 读取报 `legacy_conflict`；写入拒绝；PATCH 需 `?concept_id=` 消歧 | `resolveMisconceptionById`、HTTP B0-W08 |
| 同一 concept 内同描述多条 | `ambiguous`，候选跳过，不追加证据 | L06 |
| 版本化 ID 与描述不符 | `versioned_id_content_mismatch` 只读上报；更新拒绝 | ID17、`assertMisconceptionUpdateAllowed` |
| 历史跨知识点归并记录 | 旧记录原样保留；后续事件不再进入；诊断上报 `cross_concept_shared_description` | L08/R08 |
| 历史未归类（`general`） | 保留旧行为；可作为历史记录保留，但**不能作为证据目标** | L09 |

诊断函数 `findMisconceptionIdentityIssues(profile)` 只读，返回四类问题：

```text
duplicate_id
cross_concept_shared_description
versioned_id_content_mismatch
legacy_id_format
```

它不会自动拆分、改名或删除任何记录。

## 5. 新旧记录共存

| 场景 | 结果 |
|---|---|
| 旧记录存在，再来同描述 | 复用旧记录（不新建 v2） |
| 旧记录 A、新概念 B | A 保留，B 新建 v2（两条并存） |
| 两个概念都已有 v2 | 各用各的 ID，重建后仍是两条（R02/R04） |
| 旧记录 + v2 记录同概念且同描述 | 视为 `ambiguous`，不再写入（不做“挑一个”的猜测） |

## 6. 历史证据与人工状态

- `evidence_ids` 原样保留，包括混合的 `evt_*` / `evd_*`；
- `manual.status/severity/repair_strategy` 原样保留，新候选不重新初始化 `severity/confidence/repair_strategy/first_seen_at`（L05）；
- 人工 `resolved` 在重建后仍为 `resolved`（L04/R06）；
- 课程删除时，人工接管的记录按既有规则作为历史保留（HTTP B0-C04 断言）。

## 7. 重建行为（重要）

**会发生的**：对历史上被错误归并的画像，第一次重放时，属于其他概念的候选事件会在本概念下生成一条独立记录（因为匹配按“概念 + 描述”进行）。这是确定性的、由事件自身 `concept_ids` 决定的结果，不是文本相似度拆分。

**不会发生的**：

- 不修改旧记录的 `concept_id`；
- 不把旧事件重新分配给新记录；
- 不删除旧证据；
- 不会每次重建都增长：第二次重建匹配到已生成的记录，计数稳定（R07/R08）。

若历史画像不需要这种“补建”，可在后续阶段提供只读预览 + 人工确认，但本轮不做自动迁移。

## 8. 对任务提问的直接回答

1. **历史 ID 是否保留？** 是。`misc_*` 原样保留，复用优先于新建。
2. **历史证据是否仍能关联？** 是。`evidence_ids` 未重写，重建后仍在（L03）。
3. **历史人工状态是否保留？** 是（L04/R06），包括课程删除时的保留规则。
4. **会不会批量迁移？** 不会。没有重命名脚本、没有数据迁移、没有自动拆分。
5. **重建会不会产生重复？** 不会无限增长；首次重放可能为“历史上被归并到他概念”的事件补建一条本概念记录，之后稳定。
