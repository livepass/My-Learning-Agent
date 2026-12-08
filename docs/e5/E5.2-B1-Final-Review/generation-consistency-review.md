# F03 异步生成与提交一致性 — 独立审查

## 判定：FAIL（核心）

候选提交 `c6cf744`；确定性 Provider 屏障；原始结果 `assets/reproduction/http-results.json`。

## 1. C 组结果

| 编号 | 生成期间变化 | 实际结果 | 结论 |
|---|---|---|---|
| C01 | 当前 offer 切换为 M2（M1 仍可信） | 旧请求 409 `repair_target_changed`，`questions: 0`，当前 offer 为 M2；M2 随后出题 200 且冻结 M2 | PASS |
| C02 | 课程归档 | 409 `course_mismatch`，`questions: 0` | PASS |
| **C03** | **会话归档（写入资格失效）** | **旧请求 200，`questions: 1`；同状态新请求 409 `session_archived`** | **FAIL** |
| C04 | 生成期间删除 M1 | 409 `not_found`，`questions: 0` | PASS |
| C05 | 生成期间移除 M1 创建证明 | 409 `provenance_unknown`，`questions: 0` | PASS |
| C06 | 当前 offer 被撤销 | 产品无独立撤销接口；新教学替换由 C01 覆盖，登记为 `NOT_APPLICABLE` | — |
| C07 | offer 未变化，正常生成 | 200，题目 1，冻结 M1（V0） | PASS |
| C08 | 已提交题目重放 | `created: false`，同一 `question_id`，题目数 1 | PASS |
| C09 | 两个同 `request_id` 并发生成 | 状态 `[200, 200]`、`created: [true, false]`、同题、题目数 1 | PASS |
| C10 | 生成期间修改无关画像字段（真实 `PATCH /api/learner/profile`） | 200，题目 1；未无依据拒绝 | PASS |

## 2. C03 缺陷证据

```json
"C03": {
  "archive": 200,
  "status": 200,
  "error": null,
  "questions": 1,
  "control": {
    "archive": 200,
    "new_request_status": 409,
    "new_request_error": "session_archived",
    "questions": 0
  }
}
```

实验顺序：

1. 同一会话完成 M1 教学并接受邀请；
2. 发起 M1 正式出题，Provider 在 `出题助手` 请求处暂停；
3. `POST /api/sessions/:id/archive` 返回 200；
4. 释放 Provider；
5. 旧请求返回 200，学习记录 `questions` 从 0 变为 1；
6. 对照：另一个已归档会话的**新**出题请求返回 409 `session_archived`，`questions: 0`。

对照证明归档状态本身已使写入资格失效；旧请求绕过了复查，而不是归档未生效。

## 3. 代码位置与原因

`apps/learning-agent/src/server/routes/sessions.ts`：

- 正常写入 gate：`refusesReadOnlySessionWrite()`（约 238 行）调用 `isSessionManuallyArchived(ctx.dataDir, sessionId)` 和课程归档检查；
- 生成后复查：`revalidateRepairTarget` 回调（约 1252–1310 行）只检查：
  - `learningRecordStore.get()` 的 `pending_repair_target` / `teaching_offer`；
  - `resolveCourseContext()` 的实时课程与 `liveWritable`；
  - 重新加载的 profile/events 与 B0 权威入口；
  - **没有** `isSessionManuallyArchived` 或等价会话写入资格检查。

`learning/record-store.ts` 的 `commitQuestion()` 只通过 `sessionExists()` 判断文件存在；归档不删除文件，因此同锁检查放行。

## 4. 业务影响

产品规则（E4.7-R1）规定归档会话"仅供查看，拒绝任何学习写入"。该缺陷允许归档前发起、归档后完成的模型请求写入正式题目，产生与当前写入资格不一致的记录。任务书 T05 7.3 第 2 条明确要求"会话仍然允许学习写入"，本轮未实现。

## 5. 最小修复范围

1. 在 `revalidateRepairTarget` 中增加会话归档检查，返回 409 `session_archived`（复用 `isSessionManuallyArchived`）。
2. 可选：`commitQuestion` 增加 `sessionWritable` 回调，在 `runExclusive` 内检查；归档标记不在学习记录内，仍属跨存储读，但可缩小窗口。
3. 新增真实 HTTP 用例：生成暂停 → 归档 → 释放 → 409、题目不增；并保留"归档后新请求 409"的对照。
4. 不该修改归档接口或放宽写入规则来"修复"该问题。

## 6. 研发覆盖缺口

研发文档的 C 编号沿用 B1 的 C01–C12，与本轮任务书 C01–C10 不一致：

- 本轮 C03（会话写入资格失效）被映射为"M1 被删除/失去资格"；
- `e52-b1f-specialized.test.ts` 与 `server.e52-b1-verification.test.ts` 中没有任何 `session_archived` 并发用例；
- 因此该缺陷在研发阶段未被发现。

## 7. 结论

```text
F03_CORE_FAIL
```

C01/C02/C04/C05/C08/C09/C10 的一致性机制成立，但 C03 是任务书明确要求的写入资格场景，属于核心门禁 G11，判定 FAIL。
