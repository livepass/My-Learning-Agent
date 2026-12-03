# E5.2-B1：正式目标来源安全前置门禁（B1-1）

## 1. 修复前的最小验证

用真实生产函数与隔离数据目录复现三类路径（`e52-b1-targets.test.ts` 的 S 组）：

| 场景 | 修复前行为 | 结论 |
| --- | --- | --- |
| G0 自动创建 | 候选事件 → 投影创建记录 → `evidence_ids=[evt]` → 权威解析 `trusted` | 合法 |
| G1 来源未知 | 手工记录无引用 → `provenance_unknown` | 合法 |
| G2 通过 `update_learner_profile` 追加别人的候选事件 | **接受**：`update_learner_profile` 允许提交完整误区记录（含 `evidence_ids`），写入后 `evidence_ids[0]` 就是别人的创建事件 → 下一次解析 `trusted` | **真实绕过** |
| S04 后续候选观察 | 空引用记录被投影追加第一条候选后，`evidence_ids[0]` 变成该观察 → `trusted` | **真实绕过** |
| S06 模型声明课程归属 | `update_learner_profile` 的 `knowledge_states` 可改写 `course_id` → 课程校验通过 | **真实绕过** |
| S07 伪造 attempt 字段 | `record_learning_evidence` 参数表无 `learning_attempt`；`record_learning_event` 无法写 `evidence` | 未复现（记录排除证据） |

## 2. 修复（最小必要）

1. **引用列表与服务端创建标记不可由画像更新改写**
   - `Misconception` 新增 `origin_event_id`：创建时写入创建事件；`null` 表示“服务端确认这条记录没有创建事件”。
   - 投影在给“空引用记录”追加第一条观察时写入 `origin_event_id = null`（这条观察不是创建来源）。
   - `assertMisconceptionUpdateAllowed` 要求 `evidence_ids` 与 `origin_event_id` 与已存值完全一致；新增记录必须为空。
2. **来源证明只认服务端事实**
   - 候选引用成为证明的条件：`origin_event_id === 该引用`；`origin_event_id === undefined`（B1 之前的数据）时才回退到“首条引用”，保持 B0 已封存的历史契约。
   - `origin_event_id === null` 的记录永远不会被后续观察“追认”。
3. **课程归属不可由画像更新声明**
   - `updateProfile` 的知识状态合并保留已存 `course_id`；新增状态不得自带课程归属；改写抛 `PROFILE_FIELD_PROTECTED`（HTTP 409）。

## 3. 验收

| 编号 | 场景 | 测试 | 结果 |
| --- | --- | --- | --- |
| S01 | 合法服务端创建来源 | `S01` | PASS（`target` 建立，`origin_event_id` 即创建事件） |
| S02 | 来源未知 | `S02` | PASS（`provenance_unknown`） |
| S03 | 模型工具追加/替换引用 | `S03` | PASS（`MISCONCEPTION_IDENTITY_CONFLICT`，记录未变） |
| S04 | 后续候选观察 | `S04` | PASS（`origin_event_id=null`，仍 `provenance_unknown`） |
| S05 | 删除污染引用洗白 | `S05` | PASS（拒绝，仍不可信） |
| S06 | 模型声明课程归属 | `S06` | PASS（`PROFILE_FIELD_PROTECTED`；缺省字段保留原值） |
| S07 | 伪造 attempt 字段 | `S07` | PASS（工具无此参数；即使手工写入也只作为关联声明，不改变创建来源） |
| S08 | 合法人工管理 | `S08 + S09` | PASS（状态/严重度/修复策略仍可改） |
| S09 | 历史记录读取 | `S08 + S09` | PASS |
| S10 | 重新加载与重建 | `S10` | PASS（重建前后同一资格） |

## 4. 已知限制

- B1 之前写入的误区没有 `origin_event_id`，来源判定沿用 B0 的“首条引用”规则（已在 B0 封存说明中登记）。本轮不回填、不推断。
- `evidence_ids` 现在完全由服务端维护：人工无法通过画像接口删除历史引用。需要清理历史污染时属于独立的人工修复流程，不在本轮范围。
