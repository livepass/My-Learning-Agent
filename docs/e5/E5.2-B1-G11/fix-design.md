# G11 最小修复设计（T04）

## 1. 目标契约

- **会话存在资格**（`sessionExists`）：文件存在且未被删除/删除中 —— 语义**保持不变**。
- **会话写入资格**（新增 `sessionWritable`）：存在且未被手动归档。提交新题目前必须重新判定。
- 区分失败码：归档拒绝返回 HTTP **409 `session_archived`**，不是 `session_not_found`（文件仍在、历史仍可读）。
- 合法顺序：归档→提交 = 拒绝；提交→归档 = 合法历史，保留。
- 禁止：归档已成功，旧请求仍追加题目。

## 2. 改动清单（4 个生产文件）

### 2.1 `learning/record-store.ts`

- `LearningRecordErrorCode` 增加 `"RECORD_SESSION_ARCHIVED"`。
- `commitQuestion` 输入增加可选 `sessionWritable?: () => boolean | Promise<boolean>`。
- 在 `runExclusive` 内、`ensureWriteLock` 之后、`sessionExists` 检查之后、**幂等重放之后**、revision 检查之前判定：

```ts
// E5.2-B1-G11: 文件存在但学习者已归档。重放上面不写任何字节，
// 因此只拒绝“新”题目；历史仍可读。
if (input.sessionWritable && !await input.sessionWritable()) {
    throw new LearningRecordError("RECORD_SESSION_ARCHIVED", "会话已归档，不能保存新题目", { sessionId });
}
```

放置于重放**之后**的原因：丢失响应的重试必须取回自己已提交的题目，而不是变成错误；只有真正的新题目才被拒绝。

### 2.2 `server/session-archive-store.ts`

新增异步只读函数，供请求路径使用（请求路径禁止同步文件 IO）：

```ts
export async function isSessionManuallyArchivedAsync(dataDir: string, sessionId: string): Promise<boolean> {
    const flags = await readJsonAsync<SessionArchiveFlags>(sessionArchiveMetadataPath(dataDir), {});
    return flags[sessionId] === true;
}
```

写入侧仍唯一由 `withArchiveMetadataLock` 负责，未新增写入路径。

### 2.3 `learning/question-service.ts`

- `QuestionServiceDeps` 增加可选 `sessionWritable` 与 `withWriteEligibilityLock`。
- `mapRecordError` 增加 `RECORD_SESSION_ARCHIVED → 409 session_archived`。
- 提交段用归档所有者自己的队列包住 commit（**只包提交，不包模型调用**）：

```ts
const commit = () => deps.learningRecordStore.commitQuestion(sessionId, {
    ..., sessionExists: () => deps.sessionExists(sessionId),
    ...(deps.sessionWritable ? { sessionWritable: deps.sessionWritable } : {}),
});
const committed = deps.withWriteEligibilityLock
    ? await deps.withWriteEligibilityLock(commit)
    : await commit();
```

### 2.4 `server/routes/sessions.ts`

- `sendLearningRecordError` 增加 `RECORD_SESSION_ARCHIVED → 409 { error: "session_archived", category: "sessions" }`（与前置 gate 同形）。
- 生成路由注入：

```ts
sessionWritable: async () => !(await isSessionManuallyArchivedAsync(ctx.dataDir, basename(sessionPath))),
withWriteEligibilityLock: withArchiveMetadataLock,
```

## 3. 为什么这样满足锁约束

- **不跨模型调用持锁**：`withWriteEligibilityLock` 只包 `commit()`，模型调用在其外。
- **协调窗口最窄**：归档队列只覆盖「读取归档标记 + 记录队列内追加 + 持久化」。
- **无反向锁序**：归档路由只取归档队列；删除路径顺序执行（先记录、后归档），不嵌套；提交路径是「归档队列 → 记录队列」单向。
- **无不可重入重复获取**：提交路径不持有归档队列的其它实例；`withArchiveMetadataLock` 在该路径只获取一次。
- **异常释放**：队列用 `run.then(fn, fn)` 与 `run.then(()=>undefined,()=>undefined)`，`fn` 抛出时队列仍前进，不会卡死后续归档。
- **不声称跨进程分布式原子性**：队列为进程内；多进程写 `archives.json` 不在本轮范围（L01）。

## 4. 未改动的部分（有意保留）

- 前置 `refusesReadOnlySessionWrite()` 与 `sessionExists` 语义未改。
- 课程归档、offer/目标、误区身份复查（`revalidateRepairTarget`）未改。
- 未新增第二个 sidecar 写入路径、未引入通用事务框架。
- `answer-service` 的作答/评估路径不在本缺陷范围（G11 只针对异步题目提交）；其归档窗口作为已知限制登记，未扩大修改面。
