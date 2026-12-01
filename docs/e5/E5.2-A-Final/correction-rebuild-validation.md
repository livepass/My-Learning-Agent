# E5.2-A-Final 证据修正与持久化重建

目的：把 E5.2-A 中“只做替代性实验”的 A19/A20 换成真实事件、真实 correction、真实重建。

脚本：`apps/learning-agent/src/e52-a-final-verification.test.ts`
日志：`assets/final-test-logs/final-verification-final.txt`
数据：`assets/correction/A19F.json`、`assets/rebuild/A20.json`

实验环境：`mkdtemp(join(tmpdir(), "e52a-final-"))` 隔离目录，真实 `recordEventAndUpdateProfile` / `rebuildLearnerProjection` / `loadProfile`，不触碰任何用户数据。

---

## 1. A19F：真实 correction 撤销修复效果

### 1.1 步骤

```text
S0  seed M1（active）+ 空知识状态
    ↓ recordEventAndUpdateProfile(合格正确证据, misconception_id=M1)
S1  读取画像 → repairing
    ↓ recordEventAndUpdateProfile(createEvidenceCorrectionEvent(evidence_id, unknown))
S2  读取画像 + buildEffectiveEvidence
```

### 1.2 实际结果

| 项目 | 值 |
|---|---|
| S0 误区状态 / 画像版本 | `active` / v2 |
| 证据事件 ID | `evt_9a430ad1` |
| 证据 ID | `evd_4a176fd2` |
| S1 误区状态 / 版本 | `repairing` / v3 |
| correction 事件 ID | `evt_36d11ff0` |
| correction ID | `cor_09b839da884b79ed`（`deterministicCorrectionId`） |
| 有效证据 result | `unknown` |
| S2 误区状态 / 版本 | **`active`** / v4 |
| S2 误区 `evidence_ids` | `["evd_4a176fd2"]` |
| S2 知识状态标签 | `misconception` |
| S2 推荐 | `learn / active_misconception` |

### 1.3 结论

- correction 不是“再写一条证据”，而是改变有效证据视图；投影走 full rebuild（`projectAfterAppend`：`if (event.correction) return fullRebuildLocked`）。
- `resetDerivedFields` 先把未被人工接管的误区状态重置为 `active`，再按账本顺序重放有效证据；`unknown` 只记录证据 ID、不改变状态，因此 `repairing` 被撤销。
- 人工保护仍然优先：A20-F4 中 `manual.status.at_seq = 9999` 的 `resolved` 在重建后保持。

### 1.4 需要注意的语义

`evidence_ids` 里仍然保留 `evd_4a176fd2`，即使它的有效结果是 `unknown`。因此：

```text
misconception.evidence_ids 包含某证据  ≠  该证据支持 repairing
```

E5.2-B 若要把“关联证据数量”作为修复判据，必须读取有效证据视图，而不是数组长度。

---

## 2. A20-F1–F4：持久化重建的业务一致性

| 场景 | 重建前 | 重建后 | `changed` | 结论 |
|---|---|---|---|---|
| F1 合格正确 → repairing | `repairing` / mastery 0.3043625 / conf 0.598625 / `fragile` / `fragile_evidence` | 完全相同 | true | 一致 |
| F2 再写 incorrect → active | `active` / 0.2228694 / 0.7521509 / `misconception` / `active_misconception` | 完全相同 | true | 一致 |
| F3 correction 为 unknown → active | `active` / 0.05 / 0.35 / `misconception` / `active_misconception` | 完全相同 | true（`corrections=1`） | 一致 |
| F4 人工 `resolved`（`at_seq=9999`） | `resolved` / manual 保留 / `fragile` / `fragile_evidence` | 完全相同 | **false** | 一致，且不重写文件 |

比较字段：`misconception.status`、`evidence_ids`、`manual.status`、`state_label`、`mastery`、`confidence`、`recommendation.action`、`recommendation.reason_code`。

结论：**对由账本事件累积出来的画像，重建与增量投影在业务字段上等价**；F4 还证明人工状态不会被重建覆盖，且没有变化时不会无谓改写文件（`changed=false`）。

---

## 3. A20-F5：无账本来源的 derived 掌握度会被重写（已确认缺陷）

### 3.1 复现

```text
seed：M1(active) + concept_a（origin:"derived", mastery 0.4, evidence_ids ["ev_not_in_ledger"]）
写入：1 条合格正确证据（关联 M1）
重建：rebuildLearnerProjection
```

| 字段 | 重建前 | 重建后 |
|---|---|---|
| `status` | `repairing` | `repairing` |
| `evidence_ids` | `["evd_08298e7c"]` | `["evd_08298e7c"]` |
| `state_label` | `fragile` | `fragile` |
| `mastery` | **0.56065** | **0.3043625** |
| `confidence` | **0.69125** | **0.598625** |
| 推荐 | `practice / fragile_evidence` | 不变 |

相对增益校验：`(0.56065−0.4)/(1−0.4) = 0.26775`，`(0.3043625−0.05)/(1−0.05) = 0.26775` —— 同一条证据、同一增益，只是基线从 0.4 变成了 0.05。

### 3.2 根因

`memory/learner/projection.ts::resetDerivedFields`：

```ts
if (origin === "derived" || backedByLedger) {
    report.resetDerivedStates += 1;
    return resetDerivedKnowledgeState(state);   // mastery 0.05, confidence 0.35
}
```

注释写的是“只有 `evidence_ids` 能在账本中解析出来才视为 derived”，但实现里 `origin === "derived"` 单独成条件，未检查 `backedByLedger`。凡是 `origin:"derived"` 且掌握度含有账本无法重放的历史值（导入、种子、手工构造）的状态，首次重建都会被拉回基线。

### 3.3 影响与定性

- **不影响**由真实事件逐条累积的画像（A20-F1–F4 已证明）；
- **影响**导入/迁移/测试种子画像的数值估计；
- **不影响**误区状态、证据 ID、人工标记与推荐结果；
- 归类为“已确认缺陷（数据来源受限）”，不属本轮冻结范围内的修复对象。

建议在 E5.2-B 或独立小修中二选一：

1. 让实现符合注释：`origin === "derived" && backedByLedger` 才重置，否则标记 `legacy` 并保留；
2. 或明确“derived 一律可重建”的契约，并在导入路径禁止写入 derived 掌握度。

---

## 4. 未覆盖

- 未验证“重建期间并发写入”（`rebuildLearnerProjection` 内部有 mutex，但本轮没有构造并发竞争）；
- 未验证跨归档段（多 segment）重建；由 `rebuild-profile.test.ts` 覆盖；
- 未验证 correction 链（`supersedes`）在误区场景下的多级修正。
