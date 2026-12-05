# G11 生产写入边界审计（T02 / A01–A09）

审计对象：候选 `c6cf744`（父提交 `465637e`）的生产写入路径。结论只陈述源码与运行时证据确认的事实；未验证处标注为假设。

## 1. 逐项回答

| 编号 | 问题 | 结论 | 证据位置 |
|---|---|---|---|
| A01 | 手动归档状态实际存储在哪里？ | `<dataDir>/sessions/archives.json`，`Record<string, boolean>`；`true`=归档，`false`=显式恢复。读：`isSessionManuallyArchived()`（同步 `readJson`）；写：仅 `withArchiveMetadataLock()` 内。 | `server/session-archive-store.ts` |
| A02 | 归档操作使用什么锁或序列化机制？ | 进程内模块级 promise 队列 `withArchiveMetadataLock()`；归档、恢复、删除清理共用该队列。**不是**跨进程锁，也不覆盖学习记录文件。 | `server/session-archive-store.ts:50-56` |
| A03 | 题目提交使用什么锁或序列化机制？ | `LearningRecordStore.commitQuestion()` 内 `runExclusive(filePath)`（每记录 promise 队列）+ `ensureWriteLock()`（数据目录写入者锁）。写入 `<dataDir>/learning/<sessionId>.json` 后投影 `sessions/meta.json`。 | `learning/record-store.ts` |
| A04 | 两种写入操作是否共享协调边界？ | **否（缺陷根因）**。归档只取归档队列；提交只取记录队列 + 写入者锁。两者无共同序列化点，且归档标记不是记录文件的一部分。 | 见 §2 |
| A05 | 归档成功的业务提交时刻如何确定？ | `withArchiveMetadataLock` 内 `writeJson(archives.json)`（原子重命名）完成即业务提交，之后才返回 HTTP 200。 | `server/routes/sessions.ts` 归档路由 |
| A06 | 题目提交的业务提交时刻如何确定？ | `runExclusive` 内 `writeJsonDurable(recordFile)` 完成即业务提交；之后 `refreshProjection()`。 | `learning/record-store.ts` |
| A07 | 普通出题是否使用相同提交服务？ | 是。普通题目与正式验证题目都走 `generateAndCommitQuestion()` → `commitQuestion()`。 | `learning/question-service.ts` |
| A08 | 已提交题目的幂等重放如何处理？ | 在 `runExclusive` 内、状态机检查之前按 `requestId` 重放已提交题目，返回 `created: false`，不写任何字节。 | `learning/record-store.ts` commitQuestion |
| A09 | 是否可在不破坏锁序的前提下协调两者？ | 可以，但只能在**短窗口**内：提交路径已持有记录队列，若再取归档队列，则锁序为「归档队列 → 记录队列」；归档路由只取归档队列，删除路径是顺序执行（先记录、后归档），不存在「记录队列 → 归档队列」的反向嵌套。因此用归档队列包住提交是单向的，不会形成环。 | 见 §3 |

## 2. 缺陷根因

`server/routes/sessions.ts` 生成路由把写入资格判成「文件存在且未被删除」：

```ts
sessionExists: () => existsSync(sessionPath) && !sessionLifecycle.isBlocked(basename(sessionPath)),
```

归档会话的文件**仍然存在**，因此该判据对已归档会话返回 `true`。`revalidateRepairTarget`（模型返回后、提交前的复查）只复查课程、offer、误区身份与画像，**没有**复查会话归档标记。结果是：生成期间归档，旧请求仍通过 `sessionExists` 并在记录队列内追加 1 题；而同状态下的**新**请求在请求前置 gate `refusesReadOnlySessionWrite()` 处被 409 `session_archived` 拒绝。

即：**会话存在资格 ≠ 会话写入资格**。

## 3. 锁序论证（不引入通用事务框架）

| 路径 | 获取顺序 |
|---|---|
| 生成提交（修复后） | `withArchiveMetadataLock` → `runExclusive`（记录队列）→ `ensureWriteLock`（数据目录写入者锁） |
| 归档 / 恢复 | `withArchiveMetadataLock`（只此一把） |
| 删除清理 | 先 `learningRecordStore.remove()`（记录队列），**结束后**再 `cleanupSessionSidecars()` 内的 `withArchiveMetadataLock`（顺序，不嵌套） |
| 分支编辑 | 记录队列（`withRecordLock`），不取归档队列 |

不存在「记录队列 → 归档队列」的反向嵌套，故无死锁环；归档队列只包住提交的持久化窗口，不跨越模型调用。

## 4. 未验证假设

- 跨进程一致性未验证：`withArchiveMetadataLock` 是进程内队列，多进程各自写 `archives.json` 时无分布式互斥。本任务明确不声称跨进程原子性（见 `acceptance.md` L01）。
- 归档队列在提交期间为全局串行：不同会话的提交会在持锁窗口内彼此短暂排队（仅持久化窗口，非模型调用）。这是复用既有单一所有者的代价，记录为 L06。
