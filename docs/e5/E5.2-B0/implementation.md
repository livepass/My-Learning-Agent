# E5.2-B0 实现说明

日期：2026-12-01
性质：生产修复（误区身份唯一性 + 写入安全 + 历史兼容）
生产文件：3 个新增 / 6 个修改

---

## 1. 文件清单

| 文件 | 变更 | 作用 |
|---|---|---|
| `memory/learner/misconception-identity.ts` | **新增** | 规范化、确定性 ID、解析、写入校验、只读诊断 |
| `memory/learner/auto-profile.ts` | 修改 | 候选创建/合并改用统一身份；不再按 ID 合并 |
| `memory/learner/profile-store.ts` | 修改 | `recordEventAndUpdateProfile` 增加事务内 `validate`；错误码保留 |
| `memory/learner/learner-tools.ts` | 修改 | `record_learning_evidence` 在提交前校验误区目标 |
| `memory/learner/profile-updater.ts` | 修改 | `updateProfile` 合并误区前校验归属/身份 |
| `server/routes/learner.ts` | 修改 | PATCH 误区：ID 歧义 409、概念不匹配 409；错误码映射 409 |
| `server/routes/courses.ts` | 修改 | 课程学习者视图返回课程作用域内的误区 |
| `server/capability-policy.ts` | 修改 | 修复 learner 写路径被恒定 403 的既有缺陷（验证入口使能） |
| `e52-a-final-verification.test.ts` | 修改 | ID01–ID08 断言从“错误行为”改为“正确契约” |
| `server/capability-policy.test.ts` | 修改 | 覆盖启用/关闭两种能力状态 |

测试新增：

| 文件 | 用例 |
|---|---|
| `memory/learner/misconception-identity.test.ts` | 18 |
| `memory/learner/misconception-identity.store.test.ts` | 32 |
| `server.e52-b0-identity.test.ts` | 6 |

---

## 2. 调用链对比

### 2.1 自动误区创建（auto-profile）

```text
修复前：
  candidates → id = misc_<desc[0..24]> → find(id)
      ├─ 命中 → 追加 event_id
      └─ 未命中 → 创建（concept 取事件的 concept_ids[0] 或 general）

修复后：
  candidates → 规范化（NFC + 空白 + trim，空则跳过）
      → resolveMisconceptionByDescription(profile, concept, desc)
          ├─ resolved  → 追加 event_id（保留 status/severity/strategy/manual）
          ├─ ambiguous → warn，跳过（不猜目标）
          └─ not_found → id = misc_v2_<sha256(concept + canonical)[0..32]>
                          ├─ 同 ID 记录存在且身份一致 → 追加
                          ├─ 同 ID 记录存在但身份不同 → warn，跳过（不覆盖）
                          └─ 不存在 → 创建
```

`foreign`（其他知识点的同描述记录）不参与合并，这是 ID02/ID03/ID08 的修复点。

### 2.2 Agent 证据写入

```text
record_learning_evidence
  → createLearningEvidenceEvent（模型可声明 misconception_id）
  → recordEventAndUpdateProfile(dir, event, { validate })
        ├─ 读画像（owner + mutex）
        ├─ 去重命中 → 直接返回 duplicate（合法重放不受新门禁影响）
        ├─ correction 链校验
        ├─ validate(profile)  ← 新增：assertMisconceptionEvidenceTarget
        └─ append + 投影
```

校验内容（全部在写入临界区内）：

| 检查 | 失败码 |
|---|---|
| ID 存在 | `MISCONCEPTION_NOT_FOUND` |
| 同 ID 多条（同概念） | `MISCONCEPTION_AMBIGUOUS` |
| 同 ID 跨概念（历史归并） | `MISCONCEPTION_AMBIGUOUS` |
| 误区属于别的概念 | `MISCONCEPTION_OWNERSHIP_MISMATCH` |
| 目标是 `general` 未归类误区 | `MISCONCEPTION_UNCLASSIFIED_TARGET` |
| 证据 `course_id` 与状态课程不一致 | `MISCONCEPTION_COURSE_MISMATCH` |
| 证据带课程但概念未绑定课程 | `MISCONCEPTION_COURSE_MISMATCH` |
| 没有 `misconception_id` | 不校验，保持原行为 |

### 2.3 人工/Agent 画像更新

```text
updateProfile(dir, { misconceptions })
  → markMisconceptionManual
  → assertMisconceptionUpdateAllowed(existing, incoming)   ← 新增
  → mergeById(existing, incoming, "misconception_id")
```

拒绝条件：

- 同一 ID 指向另一个 `concept_id`（`MISCONCEPTION_OWNERSHIP_MISMATCH`）；
- 版本化 ID 与描述不再匹配（`MISCONCEPTION_IDENTITY_CONFLICT`）；
- 同一请求重复 ID，或画像中该 ID 已重复（`MISCONCEPTION_AMBIGUOUS`）；
- 缺 ID/概念/描述（`MISCONCEPTION_INVALID`）。

`ManualStamp` 与人工优先规则未改动。

### 2.4 用户 PATCH 误区

```text
PATCH /api/learner/profile/misconceptions/:miscId[?concept_id=]
  → 按 id（可选 concept 过滤）收集候选
      ├─ 0 条 → 404
      ├─ >1 条 → 409 misconception_ambiguous + concept_ids
      └─ 1 条 → body.concept_id 不一致 → 409 misconception_concept_mismatch
                否则写 status/severity/repair_strategy + manual 戳
```

`concept_id` 永远不会被请求改写；`?concept_id=` 只用于历史重复 ID 的消歧。

---

## 3. 原子性、并发与幂等

| 关注点 | 处理 |
|---|---|
| 校验与写入之间的竞态 | `validate` 在 `withMutex` 内、`appendEvent` 之前执行；没有第二套写路径 |
| 合法重放 | 去重判断在校验之前：已提交事件的重试仍返回 `duplicate` |
| 并发同键写入 | 两个请求都进 mutex；一个 `recorded`，另一个 `duplicate`（W11） |
| 撤销 | 校验失败时不写账本、不投影、不改状态（W05–W08 验证事件数不变） |
| 幂等键 | 未改动 `dedupeFingerprint` / `dedupeContentDigest` |

## 4. 新增身份不变量

```text
同一 concept + 相同规范化完整描述  → 同一条记录（可复用 legacy id）
不同 concept + 相同描述           → 两条记录
同一 concept + 不同描述           → 两条记录
新候选事件                        → 只追加到本 concept 的匹配记录
历史记录                          → id、证据、状态、人工标记均不重写
重放                              → 不新增重复记录；不把他 concept 的事件写回旧记录
```

## 5. 顺带修复的必要缺陷（非身份算法）

`server/capability-policy.ts` 的 learner 分支原本：

```ts
if (/\/knowledge\//.test(path) || /\/misconceptions\//.test(path)) return "learnerManage";
```

无论 `learnerManage` 是否启用都返回该 id，而调用方把任何非空返回值当 403。结果：**所有画像编辑（含前端 `updateMisconception`）恒定 403**，B0 无法通过真实 HTTP 验证合法更新与跨概念拒绝。

最小修复：

```ts
if ((/\/knowledge\//.test(path) || /\/misconceptions\//.test(path))
    && !caps.capabilities.learnerManage.enabled) return "learnerManage";
```

- 能力启用（默认）→ 放行到路由，由身份校验把关；
- 能力关闭 → 仍 403 `learnerRead`（`l1Enabled=false` 时读写一起关）。

这是让既有前端编辑能力恢复正常，不是新功能；已在 `acceptance.md` 的变更清单与风险中单独登记。

## 6. 未改动

- `applyEvidenceToLinkedMisconception` 的状态规则（active/repairing 门槛、人工 `at_seq`）；
- 掌握度、稳定性、证据权重、推荐优先级、复习资格、B2 状态机；
- `Misconception` 数据结构（无新字段、无 `course_id`）；
- 账本格式与幂等键；
- 历史数据（无批量重命名、无自动拆分）。
