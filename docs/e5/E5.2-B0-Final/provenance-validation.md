# E5.2-B0-Final 历史来源可信性

日期：2026-12-01
覆盖：F02、真实账本追溯、关联资格

---

## 1. 为什么不能只看 ID

`misconception_id` 唯一只能证明“这条记录的身份”，不能证明“它的历史证据都属于这个知识点”。E5.2-A-Final ID08 的旧数据里，课程 B 的候选事件仍可能挂在课程 A 的记录上；B0 阻止了新的归并，但没有判定旧记录是否已被污染。

同样不能作为判据的：

- 旧格式 ID；
- 不同知识点出现相同描述（B0 后这是合法的）；
- `evidence_ids` 里有 `evt_*`；
- 引用数量多。

## 2. 追溯方式

`assessMisconceptionProvenance(profile, events, target)`：

```text
索引账本：event_id → event；evidence_id → LearningEvidence（evidenceFromEvent）
对 target.evidence_ids 的每一项：
  ├─ 是事件：
  │    ├─ 事件 concept_ids[0] ≠ target.concept_id        → foreign / conflict
  │    ├─ 候选描述（规范化后）包含 target.description      → candidate / trusted
  │    └─ 其余                                            → unverified
  ├─ 是结构化证据：
  │    ├─ evidence.concept_id ≠ target.concept_id         → foreign / conflict
  │    ├─ evidence.misconception_id 指向别处               → foreign / conflict
  │    └─ 其余                                            → evidence / trusted
  └─ 账本里找不到                                        → missing / unverified
```

分类优先级：

```text
identity_conflict     版本化 ID 与内容不符，或同 ID 重复
unclassified          concept_id = general
provenance_conflict   存在可证明的跨知识点/跨目标引用
provenance_unknown    有无法核验的引用，或完全没有引用
trusted               所有引用都可核对且属于本记录
```

`trusted` 只表示工程来源可核对，不表示误区在教育学上成立。

## 3. 实际结果

文件：`memory/learner/misconception-identity.store.test.ts`（F02 组，使用真实 `recordEventAndUpdateProfile` 生成的账本）

| 场景 | 结果 |
|---|---|
| 候选事件创建、概念与描述一致 | `trusted`；`require_trusted` 放行 |
| A 记录里塞入 B 概念的候选事件 | `provenance_conflict`，`conflict_refs` 精确指向该事件；关联被拒 |
| 引用不存在的 `evt_*` | `provenance_unknown` |
| `evidence_ids` 为空 | `provenance_unknown`（不冒充可信） |
| 同时有一条合法引用和一条跨概念引用 | `provenance_conflict`（冲突优先，不因“大部分正常”而放过） |

## 4. 关联策略

| 入口 | 策略 | 结果 |
|---|---|---|
| Agent `record_learning_evidence` | `allow_unknown` | `trusted`/`provenance_unknown` 可关联；`identity_conflict`/`provenance_conflict`/`unclassified` 拒绝；日志记录 `trust` |
| 默认（未指定） | `require_trusted` | 只允许 `trusted`；缺账本直接拒绝 |
| 未来正式 B2 证据 | 应使用 `require_trusted` | 未实现（E5.2-B3） |

为什么 Agent 允许 `provenance_unknown`：合法人工创建的误区没有候选事件（教学测试中的夹具就是这种），把它一律拒绝会让“人工确认的误区”永远无法记录修复证据。它仍然不能冒充可信：日志会记录 `trust=provenance_unknown`，且任何可证明的冲突都会阻断。

## 5. 不做什么

- 不按文本相似度拆分旧记录；
- 不自动删除/改写跨概念引用；
- 不把 `provenance_unknown` 描述成“已验证”；
- 不把 `trusted` 描述成“误区诊断正确”。

## 6. 未验证

- 真实用户画像中 `provenance_conflict` 记录的数量；
- 多归档段账本的追溯（`readEvents` 已合并所有段，本轮未单独构造轮转场景）；
- correction 后的事件是否影响候选来源判定（correction 只改变证据结果，不改变事件概念，本轮未构造组合）。
