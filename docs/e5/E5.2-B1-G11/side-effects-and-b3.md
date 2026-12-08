# G11 被拒绝生成的持久化副作用审计（T06）与 B3 引用核实（T07）

## 1. 被拒绝生成（R01 / R02）的副作用

拒绝发生在 `commitQuestion` 的写入边界内、追加题目之前。逐项核对修复后 `g11-after.json`：

| 检查项 | 实测 | 判定 |
|---|---|---|
| 新增 questions | 0 | 通过 |
| 新增 exposures | 0 | 通过 |
| 新增 attempts | 0 | 通过 |
| 新增正式学习证据 | 0（`events.delta: 0`） | 通过 |
| 错误冻结 repair_target | 无（`frozen_target: null`） | 通过 |
| 覆盖合法历史题目 | 无（revision 1、step `conversation`、questions 空） | 通过 |
| 写入虚假成功记录 | 无（响应 409，记录未变） | 通过 |
| 错误推进 checkpoint | 无（revision 1 不变） | 通过 |
| 错误消费权威邀请 | 无（`pending_offer` / `teaching_offer` 保持 R01 归档前状态） | 通过 |
| 更新误区修复状态 | 无（`profile.delta_refs: 0`，状态仍 `active`） | 通过 |

归档操作自身写入 `sessions/archives.json`（`{sessionId: true}`）属于归档元数据，是预期变化，与被拒绝的生成无关。

结论：被拒绝的旧请求不产生任何题目/曝光/作答/证据/检查点/邀请/误区状态副作用。

## 2. B3 引用核实（T07）

### 2.1 三个观察时点

| 时点 | 场景 | 记录内容 |
|---|---|---|
| T0 | 同概念普通题目：出题→作答→评估→定稿 | `delta_refs: 0`，`events_delta: 1`，`status_after: active` |
| T1 | 完整正式验证链：教学→邀请→出题→冻结→作答→评估→定稿 | `delta_refs: 0`，`events_delta: 1`，`status_after: active`；作答事件 `event_type: learning_evidence`、`evidence_kind: application`、`has_misconception_id: false`、`derived_candidates: null` |
| T2 | T1 后事件普查 | `event_types: {concept_explained: 1, learning_evidence: 2}`；`repair_evidence_events: 0`；`evidence_with_misconception_id: 0`；误区 `status: active`、`origin_event_id` 与 `evidence_ids` 仍是创建事件 |

### 2.2 结论

- 教学链与正式验证作答链**都没有**新增误区引用：`Δrefs_teaching = refs(T1) − refs(T0) = 0`，`Δrefs_answer = refs(T2) − refs(T1) = 0`。
- 作答事件不带 `misconception_id`，也没有 `repair` 类事件；这与 `learning/evidence-adapter.ts` 的行为一致：缺少已验证来源时显式省略 `misconception_id`。
- 因此 seal 中 V0 的 `b3_refs: 1` 是**已存在的合法创建来源引用**（`origin_event_id`，创建事件本身），不是新的正式修复证据。
- 误区状态保持 `active`，未发生 `active → repairing` 推移。

判定：`b3_refs: 1` 不构成 B3 已实现的证据；本轮未实现 B3，未删除任何合法历史引用，G21 维持 PASS。
