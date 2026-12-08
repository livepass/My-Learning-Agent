# F01 历史来源正式资格 — 独立审查

## 判定：PASS

独立脚本 `assets/reproduction/review-f01.mjs`，只调用生产模块与隔离学习者目录；结果 `assets/reproduction/f01-results.json`。

## 1. A 组结果

| 编号 | 构造 | 实际结果 | 结论 |
|---|---|---|---|
| A01 | 合法创建后删除 `origin_event_id`，保留首条匹配引用 | `trust: trusted`，`authoritative: false`，formal `provenance_unknown` | PASS |
| A02 | 真实服务端创建标记 | `origin_matches: true`，`trust: trusted`，`authoritative: true`，formal `trusted` | PASS |
| A03 | `origin_event_id: null` + 首条引用 | formal `provenance_unknown` | PASS |
| A04 | 创建标记指向另一知识点的事件 | `trust: provenance_conflict`，`conflict_refs: 1`，formal `provenance_conflict` | PASS |
| A05 | 创建标记的描述与误区不一致 | formal `provenance_unknown` | PASS |
| A06 | 普通画像更新尝试写入 `origin_event_id: "evt_forged"` | 更新抛 `MISCONCEPTION_IDENTITY_CONFLICT`；原 origin 保留；status 仍 `active`；formal 仍 `trusted`（基于原创建） | PASS |
| A07 | 历史记录普通读取 | `resolveMisconceptionById` 返回 `resolved`，描述一致 | PASS |
| A08 | 人工改 `repairing` + `repair_strategy` | 状态与策略保存成功；formal 仍 `provenance_unknown` | PASS |
| A09 | `origin: null` 后追加同描述候选观察 | origin 仍 `null`，引用数 1，候选已追加；formal `provenance_unknown` | PASS |
| A10 | 对来源事件追加 correction（结果改为 incorrect） | 前后均 `provenance_unknown`，origin 仍 `null` | PASS |

## 2. 关键代码

- `memory/learner/misconception-identity.ts`
  - `MisconceptionProvenance.authoritative_proof`；
  - `provesOrigin()`：字符串 marker 才 `authoritative: true`；`null` 永不证明；缺失 marker 只保留历史首条引用分类；
  - `resolveTrustedMisconceptionTarget()`：`require_trusted` 下 `authoritative_proof === false` → `provenance_unknown`。
- `memory/learner/auto-profile.ts`：创建时写 `origin_event_id = event_id`；空引用追加时写 `null`。
- `memory/learner/profile-updater.ts`：受保护字段校验；A06 的伪造更新被拒绝。
- `memory/learner/projection.ts` / `rebuild-profile.ts`：重建保留误区行，不按 `evidence_ids[0]` 回填。
- `learning/repair-target.ts`：只委托 B0 权威入口。

## 3. 结论与限制

历史首条引用不能单独构成正式来源证明，真实新创建误区仍能进入正式流程；普通读取与人工管理保持兼容。未发现"删除全部历史误区"或"禁止所有正式目标"的规避。

限制：服务端正式 attempt 证据（B3 预留）当前无生产写入路径，未验证其端到端效果；历史数据不自动迁移。
