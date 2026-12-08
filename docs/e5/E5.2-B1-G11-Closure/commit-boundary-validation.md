# G11 最终持久化窗口验证（R04 / S07）

结论：**PASS**。在真实提交函数与真实归档入口上，最终持久化窗口的两个方向都被真实竞争复现并断言通过；不存在「归档完成后才新增题目」的路径，也不存在提交异常导致归档队列死锁。

## 1. 被测对象与证据边界

| 层 | 生产代码 | 位置 |
| --- | --- | --- |
| 提交（唯一写入路径） | `LearningRecordStore.commitQuestion` | `apps/learning-agent/src/learning/record-store.ts:856` |
| 提交编排 | `generateAndCommitQuestion` 第 8 步（`withWriteEligibilityLock` 只包住提交） | `apps/learning-agent/src/learning/question-service.ts:393` |
| 归档队列（单一所有者） | `withArchiveMetadataLock` | `apps/learning-agent/src/server/session-archive-store.ts:52` |
| 归档入口 | `POST /api/sessions/:id/archive` / `unarchive` 路由体 | `apps/learning-agent/src/server/routes/sessions.ts:2199` |
| 生成路由装配 | `sessionWritable` / `withWriteEligibilityLock: withArchiveMetadataLock` | `apps/learning-agent/src/server/routes/sessions.ts:1276`–`1279` |
| 写资格判定 | `sessionWritable` → `RECORD_SESSION_ARCHIVED` → 409 `session_archived` | `record-store.ts:922`、`question-service.ts:153` |

行号以验证时的代码版本 `8319c578edc98ff6bab763d4824b83322be8de50` 为准（tree `a943fbd0…`）。

新增测试：`apps/learning-agent/src/server.g11-commit-boundary.test.ts`（4 个用例，真实 `SessionMetaStore` / `LearningRecordStore` / `CourseStore` + 真实 learner store，同一临时 dataDir）。

**与既有 HTTP 证据的分工**：`server.g11-archive-commit.test.ts`（C03 系列）已经覆盖「模型生成期间归档」的 HTTP 竞争；本轮补的是它覆盖不到的**最后一个窗口**——提交内部「读写资格 → 追加记录」之间。该窗口无法通过 HTTP 层命中（模型完成后到提交之间没有可停靠的接缝），因此改用进程内真实路由 + 真实 store，并以 barrier/deferred 控制顺序。

**没有做的事（防止证据夸大）**：

- 未给生产接口加测试专用暂停开关；未 mock 提交链路上的队列；未用 `sleep` 制造时序；未把 `withArchiveMetadataLock` 换成测试队列（只在外层包一层「进入即记录」的观察器，顺序由测试自己在生产队列上排队决定）。
- 顺序判定以**持久化事实**为准（记录内容、`archives.json` 内容、提交边界内读到的归档标志），不以 HTTP 应答先后为准。

## 2. 用例与断言

### P01 提交先拿到锁，归档排队（commit-first）

驱动方式：测试先在**生产归档队列**上排一个占位任务并保持不释放；随后用真实 `generateAndCommitQuestion`（`withWriteEligibilityLock` 为生产队列，外层观察器在进入时记录归档标志、退出时再记录）发起提交，用真实归档路由发起归档。

| 断言 | 结果 |
| --- | --- |
| 模型调用已到达（`complete` 已进入） | ✅ |
| 占位任务持有期间：归档路由尚未写应答、`archives.json` 不存在、记录字节未变 | ✅ `[P01-during-hold]` |
| 释放后提交成功：`ok:true`、`created:true` | ✅ |
| 提交边界内读到的归档标志：进入时 `undefined`、追加后仍 `undefined`（题目先落盘） | ✅ `flagAtCommit == [undefined, undefined]` |
| 之后归档完成：路由 200，`archives.json[session]=true` | ✅ |
| 记录快照：恰好 1 题、`revision=2`、`step=awaiting_answer`、`checkpoint.question` 指向该题 | ✅ |
| 归档完成后再次出题：409 `session_archived`，记录字节不变，题目数仍为 1 | ✅ |

原始日志：`assets/concurrency/p01-p04-commit-boundary.log` → `[P01-during-hold]`、`[P01]`。

> 状态层说明：提交本身没有独立 HTTP 应答（它是服务结果，路由会映射为 200）；日志中的 `commit_ok` / `commit_created` 是服务结果，`archive_status` 是路由 HTTP 状态。P01 的「题目先于归档元数据持久化」由 `flagAtCommit`（提交边界内的真实文件读取）与记录快照共同证明，不依赖应答顺序。

### P02 归档先完成，提交被拒（archive-first，误区验证出题）

前置：真实 learner store 中写入带课程归属的知识点状态与一条服务创建的误区事件；真实 `resolveRepairTarget` → 真实 `beginTeachingTarget` / `completeTeachingTarget` 生成 `teaching_offer`；真实 `POST /learning/repair-target` 写入 `pending_repair_target`。随后以 `intent: "misconception_verification"` + `repair_offer_id` 走真实生成路由，`completeModel` 用 deferred 停住。

| 断言 | 结果 |
| --- | --- |
| 模型确实收到针对性验证提示（`本次针对性验证` + 误区原文） | ✅ 1 次调用 |
| 归档先完成：200 | ✅ |
| 释放后提交：409 `session_archived` | ✅ |
| 记录字节与归档前完全一致；0 题；checkpoint/exposures/attempts 不变 | ✅ |
| `pending_repair_target`、`teaching_offer` 未被修改 | ✅ |
| `archives.json[session]=true` | ✅ |

原始日志：`[P02]`（`record_byte_identical:true`、`pending_repair_target_preserved:true`、`teaching_offer_preserved:true`）。

### P03 提交异常释放锁，后续归档/出题继续

真实 `generateAndCommitQuestion` + 真实归档队列；`sessionWritable` 在提交内部抛错（模拟提交异常）。

| 断言 | 结果 |
| --- | --- |
| 异常被映射为 `503 learning_unavailable`，0 题 | ✅ |
| 之后归档 200、恢复 200（队列未死锁） | ✅ |
| 之后一次合法普通出题 200、`created:true`、1 题 | ✅ |

依据：`withArchiveMetadataLock` 的尾链为 `run.then(() => undefined, () => undefined)`，拒绝不会截断队列。原始日志：`[P03]`。该项关闭了「提交异常是否会让归档队列永久卡死」的待验证问题（见 `known-limitations.md`）。

### P04 归档先完成 + 普通知识点出题，恢复后继续

与 P02 相同的竞争方式，但请求为**普通知识点出题**（无 intent、无目标）。

| 断言 | 结果 |
| --- | --- |
| 归档 200；释放后出题 409 `session_archived`；记录字节不变、0 题 | ✅ |
| 恢复 200；再次普通出题 200、`created:true`、恰好 1 题 | ✅ |
| 恢复后 `archives.json[session]=false`（显式 false，不是删除标记） | ✅ |

原始日志：`[P04]`。

## 3. 判定

| 验收点 | 判定 | 依据 |
| --- | --- | --- |
| 提交先完成 → 题目合法保留，归档后不可再追加 | PASS | P01 |
| 归档先完成 → 新题拒绝 409，记录与目标/邀请不变 | PASS | P02（验证题）、P04（普通题） |
| 提交异常不阻塞归档与后续提交 | PASS | P03 |
| 普通知识点出题重复验证 | PASS | P04 |
| 无测试专用生产控制、无 mock 队列、无 sleep | PASS | 测试源码 |
| 跨进程归档协调 | 不在本包范围 | 见 `known-limitations.md` L01 |

复现命令：

```bash
npx vitest run apps/learning-agent/src/server.g11-commit-boundary.test.ts
```

本次运行：4/4 通过，exit 0，耗时约 5.5s（含收集）。
