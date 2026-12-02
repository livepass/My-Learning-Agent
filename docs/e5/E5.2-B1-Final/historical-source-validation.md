# E5.2-B1-Final F01 — 历史来源正式资格保护

## 1. 问题与契约边界

B0 的 `assessMisconceptionProvenance()` 对没有 `origin_event_id` 的 B1 之前历史记录，用「首条引用 `evidence_ids[0]` 与候选事件匹配」作为来源证明。该规则对**普通读取与历史分类**是必要的兼容，但它不能证明这条记录确实由该事件**创建**。B1 的正式入口 `resolveTrustedMisconceptionTarget(..., provenance_policy: "require_trusted")` 直接复用了这个分类，于是历史首条引用被当成正式权威来源。

本轮只区分两件事，不迁移历史数据：

| 概念 | 含义 | 用途 |
|---|---|---|
| 历史兼容来源判断 | `trust === "trusted"`，`authoritative_proof === false` | 普通读取、画像管理、人工状态/策略维护 |
| 正式权威来源证明 | `trust === "trusted"`，`authoritative_proof === true` | `require_trusted` 正式教学目标 / 验证邀请 |

## 2. 修复前复现（父提交 465637e）

原始日志：`assets/before-fix/repro.txt`（`e52-b1f-repro.test.ts`，真实 HTTP + 真实 L1 写入路径）。

| 组 | 构造 | `provenance` | `trusted_status` | `resolveRepairTarget` | HTTP 正式目标 |
|---|---|---|---|---|---|
| G0 新创建 | `origin_event_id = 真实创建事件` | `trusted` | `trusted` | `ok` | — |
| G1 无引用 | `origin_event_id = undefined`, `evidence_ids = []` | `provenance_unknown` | `provenance_unknown` | `provenance_unknown` | 409 `provenance_unknown` |
| G2 历史首条引用 | `origin_event_id = undefined`, 首条引用与知识点/描述匹配的真实事件 | `trusted` | **`trusted`** | **`ok`** | **200，建立了正式 offer** |

R01 结论：**风险复现**。没有独立创建证明的历史记录可以冒充权威创建来源，并通过真实 HTTP 建立正式验证邀请。

## 3. 实现（统一入口，不在业务调用方重复判断）

- `apps/learning-agent/src/memory/learner/misconception-identity.ts`
  - `MisconceptionProvenance` 新增 `authoritative_proof: boolean`。
  - `assessMisconceptionProvenance()` 的 `provesOrigin(id)` 返回 `{ proof, authoritative }`：
    - `origin_event_id === null`（服务端明确记录「无创建事件」）→ 永不证明；
    - `origin_event_id` 为字符串且等于该引用 → `proof: true, authoritative: true`；
    - `origin_event_id === undefined`（pre-B1 行）→ `proof: id === evidence_ids[0]` 保留历史分类，但 `authoritative: false`；
    - 服务端自有 attempt 证据（`hasServerAttemptProvenance`）仍是预留的权威路径。
  - `resolveTrustedMisconceptionTarget()` 在 `require_trusted` 下增加唯一门禁：`provenance.authoritative_proof === false` 时返回 `provenance_unknown`，detail 明确「只有首条引用，缺少可验证的创建证明」。
- `apps/learning-agent/src/memory/learner/auto-profile.ts`：创建标记由服务端投影写入；`evidence_ids`/`origin_event_id` 不可被画像更新改写（B1 既有保护）。
- `apps/learning-agent/src/learning/repair-target.ts`：`resolveRepairTarget()` 仍只委托 B0 权威入口，未重复实现历史判断。

### 禁止推断式回填

`origin_event_id` **不会**由以下信息自动回填：`evidence_ids[0]`、相同描述、相同知识点、时间戳接近、模型推断、人工标记、当前课程绑定。`resetDerivedFields()` / `rebuildProfileFromEvents()` 保留既有误区行，重放时只追加证据；删除标记的历史行在完整重建后**不会**被重新提升。这由 `misconception-formal-source.test.ts` 的 P09 断言覆盖。

## 4. 验收覆盖

| 编号 | 场景 | 结果 | 证据 |
|---|---|---|---|
| P01 | 新创建且有真实创建来源 | 正式资格通过 | `misconception-formal-source.test.ts` |
| P02 | 历史记录没有引用 | `provenance_unknown`，assert 抛 `MISCONCEPTION_PROVENANCE_UNTRUSTED` | 同上 |
| P03 | 历史首条引用匹配但无法证明创建 | `trust === "trusted"`、`authoritative_proof === false`、正式入口拒绝 | 同上 |
| P04 | `origin_event_id = null` 后出现匹配候选 | 不提升 | 同上 |
| P05 | 创建来源指向其他知识点 | `provenance_conflict` | 同上 |
| P06 | 创建来源描述不符 | `provenance_unknown` | 同上 |
| P07 | 历史记录普通读取 | `resolveMisconceptionById` 仍 `resolved` | 同上 |
| P08 | 人工状态/策略管理 | `repairing` + `repair_strategy` 保留，仍不能换取正式资格 | 同上 |
| P09 | 合法记录重启、重建 | 标记与 `trusted` 保持一致；历史行重建后不被回填 | 同上 |
| P10 | 真实 HTTP 正式入口 | 不带 `teaching_offer_id` 的请求一律 409，历史来源无法绕过 | `assets/http-tests/specialized-http.txt`、`assets/after-fix/repro.txt` |

`misconception-trusted-target.test.ts`（B0，29 例）中依赖旧正式资格的 T02 用例按**契约变更**更新：先断言历史兼容分类 `trusted / authoritative_proof: false` 与正式入口 `provenance_unknown`，再补上服务端创建标记后断言 `trusted`。没有删除任何断言来换取通过。

## 5. 对照结果

`assets/after-fix/repro.txt`：G2 仍为历史兼容 `trusted`，但 `authoritative: false`、`trusted_status: provenance_unknown`、`repair: provenance_unknown`；HTTP 历史记录返回 409 `teaching_offer_missing`，邀请列表为空。G0 保持 `trusted / authoritative: true`。

## 6. 已知限制

- 服务端正式 attempt 证据属于预留契约；当前生产没有写入该证据的路径，待 B3 权威路径完成后验证。
- 历史数据不自动迁移；缺少创建证明的记录只能保守降级，不能获得正式误区验证资格。
- 跨学习者存储与课程存储的竞态窗口仍保留为既有已知限制。
