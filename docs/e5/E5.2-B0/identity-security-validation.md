# E5.2-B0 身份安全验证

日期：2026-12-01
覆盖：用户写入、Agent 写入、真实 HTTP、课程作用域、失败不落账、并发与幂等

---

## 1. 写入入口清单

| 入口 | 路径 | 本轮处理 |
|---|---|---|
| 自动画像（候选） | `auto-profile.applyLearningEventToProfile` | 统一身份，禁止跨概念合并 |
| 用户编辑 | `PATCH /api/learner/profile/misconceptions/:id` | 歧义/跨概念拒绝；概念不可改写 |
| 批量画像更新 | `updateProfile`（`update_learner_profile` 工具，未在能力白名单） | 归属/身份校验 |
| Agent 证据 | `record_learning_evidence` 工具 | 提交前事务内校验 |
| Agent 事件 | `record_learning_event` | 不产生 `misconception_id`，无需校验 |
| 局部补丁 | `patch_learner_profile` | 不写误区 |
| 课程删除 | `forgetCourseProfileData` | 只按概念/课程清理，未扩大范围 |
| 重建 | `rebuildLearnerProjection` | 复用同一创建逻辑 |

## 2. 服务端身份校验（W01–W12）

文件：`memory/learner/misconception-identity.store.test.ts`（32 用例）

| 编号 | 场景 | 结果 |
|---|---|---|
| W01 | 合法人工编辑（severity/status） | 成功，人工戳写入 |
| W02 | 同 ID 覆盖另一知识点 | 拒绝 `MISCONCEPTION_OWNERSHIP_MISMATCH`，原记录不变 |
| W03 | 合法新增（v2 ID） | 成功 |
| W04 | Agent 工具声明跨概念误区 | 工具抛错，**事件数 0** |
| W05 | 不存在的 ID | `MISCONCEPTION_NOT_FOUND`，事件数 0 |
| W06 | 证据概念与误区概念不一致 | `MISCONCEPTION_OWNERSHIP_MISMATCH`，事件数 0 |
| W07 | 证据课程与知识点课程不一致 | `MISCONCEPTION_COURSE_MISMATCH`，事件数 0 |
| W08 | 同 ID 多条（歧义） | `MISCONCEPTION_AMBIGUOUS`，事件数 0 |
| W09 | 不携带误区 ID 的普通证据 | 正常写入，行为未变 |
| W10 | 同 `dedupe_key` 重试 | 第二次 `duplicate`，账本 1 条 |
| W11 | 并发同键写入 | 一个 `recorded`、一个 `duplicate`，账本 1 条，状态 `repairing` |
| W12 | `l1Enabled=false` | 工具白名单只剩 `l2_query`/`l2_lint`/`l3_recall`，无 learner 工具 |

“事件数 0”由 `loadEvents(dir).length` 直接读取账本，不是页面状态推断。

## 3. Agent 权限关系（源码）

```ts
// shared/capabilities.ts
learnerRead   → get_learner_context, review_learner_profile, assess_learning_prerequisites
learnerManage → record_learning_event, record_learning_evidence, patch_learner_profile
```

- `update_learner_profile` 存在于 `learner-tools.ts`，但**不在** `learningToolNames` 白名单，`learning-extension.ts` 会按白名单过滤，模型无法调用；
- `record_learning_evidence` 的 `misconception_id` 只是模型声明，权威来源是提交时画像里的记录；
- 工具本身不检查 `misconception_id` 是否存在——校验被放在存储事务内，任何调用方（今天或将来）都无法绕过。

## 4. 真实 HTTP（`server.e52-b0-identity.test.ts`，6 用例）

真实服务进程 + 独立 HOME + 真实 `profile.json`，请求全部走生产路由。

| 编号 | 请求 | 实际结果 |
|---|---|---|
| B0-W01 | `PATCH /api/learner/profile/misconceptions/misc_legacy`（status/severity） | 200；落盘 `repairing`/0.8；`manual.status` 存在 |
| B0-W02 | 同上 + `concept_id=concept_b` | 409 `misconception_concept_mismatch`；落盘记录逐字段不变 |
| B0-W08 | `PATCH …/misc_dup` | 409 `misconception_ambiguous`，返回 `concept_ids: [concept_a, concept_b]` |
| B0-W08 | `PATCH …/misc_dup?concept_id=concept_b` | 200；只有 B 的记录变为 0.7，A 仍 0.5 |
| B0-C01/02/03 | `GET /api/courses/{A}/learner`、`…/{B}/learner` | A：`misc_c`、`misc_dup`、`misc_legacy`；B：`misc_dup`、`misc_v2_…`；互不包含对方概念 |
| B0-C05 | 同上 + `GET /api/learner/profile` | 未归类记录只出现在全量画像，不进入任何课程视图 |
| B0-C04 | 归档 + `DELETE /api/courses/{A}` | 200；课程 A 的派生记录（`misc_c`）被清理；B 的记录与 `evidence_ids`（`evt_b_keep`）保留；W01 中人工接管过的 `misc_legacy` 作为历史保留 |
| B0-C06 | 跨课程写请求（B0-W02） | 409，未发生写入 |

### 4.1 必要的前置修复

运行 HTTP 用例时发现：`PATCH /api/learner/profile/knowledge|misconceptions` **恒定 403**，原因是 `disabledRouteCapability` 对这两个路径无条件返回 `learnerManage`，而调用方把任何非空返回值当拒绝。前端 `api/learner.ts` 确实在调用该接口，因此这不只是测试问题。

最小修复 + 回归（`server/capability-policy.test.ts`）：

```text
learnerManage 启用 → PATCH knowledge/misconceptions 放行（由身份校验把关）
l1Enabled=false   → 仍返回 learnerRead（读写一起关闭）
```

## 5. 失败请求不落账

| 失败类型 | 证明 |
|---|---|
| 不存在 / 跨概念 / 歧义 / 课程不符 | W05–W08 断言 `loadEvents().length === 0`；W04 走真实工具路径同样为 0 |
| 更新被拒 | W02 断言落盘记录与请求前逐字段相同 |
| HTTP 拒绝 | B0-W02 读取 `profile.json` 对比请求前后，无变化 |
| 无误区 ID | W09 正常写入，证明门禁没有误伤普通证据 |

## 6. 并发与幂等

- 校验在 `withMutex` 内、`appendEvent` 之前，不存在“校验通过后身份被改”的窗口；
- 去重命中在校验之前返回，合法历史重放不受新门禁影响（W10）；
- 两个同键请求串行化后一个 recorded、一个 duplicate（W11）；
- 没有新增第二套写路径，所有写入仍经 `recordEventAndUpdateProfile` / `mutateProfile`。

## 7. 未验证

- 多进程并发（同一数据目录两个 owner）：由既有 writer lock 机制负责，本轮未构造；
- Agent 工具在真实模型会话中的端到端调用（真实模型 403，未执行）；
- 会话与课程的绑定关系对 Agent 证据的约束：Agent 证据不携带 `course_id`，结构上无法伪造课程；带 `course_id` 的路径（B2 适配器）已由 W07 覆盖。
