# 合并资格判定与修复建议

## 1. 判定

```text
E52_B1_FINAL_CORE_NOT_PASS
NOT_READY_FOR_MERGE
```

依据：核心门禁 **G11 实时课程及会话写入资格复查 = FAIL**。C03 可确定复现：生成期间归档会话，旧请求仍以 200 写入 1 道题；同一归档状态下的新请求被 409 `session_archived` 拒绝。

其他核心门禁 G03、G06–G10、G12、G13、G15–G18 均通过独立验证。F01、F02、F04 不构成阻塞；F02 的跨会话交接为产品约束（L12），需用户确认。

## 2. 修复前不得合并

- 不得把 C03 解释为"跨存储原子性限制"（L01）而放行：正常写入 gate 已经能在同一请求内读取归档标记，生成后复查也应能读取。
- 不得以"全量测试通过"或"浏览器 8/8"抵消 C03：研发测试没有该场景，浏览器脚本也没有归档并发步骤。
- 不得以"已在 main"视为通过：main 当前确实包含该缺陷，需要新的修复提交与重新验收。

## 3. 最小修复范围

1. `apps/learning-agent/src/server/routes/sessions.ts`
   - 在 `revalidateRepairTarget` 回调中增加会话归档检查：
     ```ts
     if (isSessionManuallyArchived(ctx.dataDir, basename(sessionPath))) {
       return { ok: false as const, code: "session_archived", message: "会话已归档，本次题目未提交。" };
     }
     ```
   - 位置应在课程复查之前或之后均可，但必须在 `commitQuestion` 之前。
2. 可选加固：`learning/record-store.ts` 的 `commitQuestion` 增加 `sessionWritable?: () => boolean`，在 `runExclusive` 内调用，缩小"复查通过→提交"的窗口。归档标记不在学习记录内，仍属跨存储读取；不要求分布式事务。
3. 测试：
   - 新增真实 HTTP 用例：M1 生成暂停 → `POST /api/sessions/:id/archive` → 释放 → 409 `session_archived`，`questions` 不变；
   - 保留对照：归档后新请求 409 `session_archived`、`questions: 0`；
   - 回归 C01/C02/C04/C05，确认没有放宽既有拒绝。
4. 文档：修正 `generation-commit-consistency.md` 的 C 编号映射，补上本轮 C03 的对应关系。

## 4. 重新验收清单

| 项 | 要求 |
|---|---|
| C03 | 旧请求 409，题目 0；对照新请求 409 |
| C01/C02/C04/C05 | 保持 409 / 题目 0 |
| G11 | PASS |
| G12/G13 | 不回退 |
| 定向回归 | 覆盖 sessions/record-store/answer/question 相关文件，0 失败 |
| 全量 | 0 失败（允许登记既有 L08 抖动，但需单文件复跑证据） |
| tsc / build | exit 0 |
| 浏览器 | S1–S5c 8/8 不回归 |

## 5. main 已合并的处理

PR #32 已把候选合并进 main（merge commit `b9f81d8`）。建议：

1. 不回退/强推 main（未授权，且会重写历史）；
2. 在 `feat/e52-b1-trusted-misconception-target` 上新增修复提交；
3. 重新完成独立验收，重点是 G11；
4. 通过后由用户决定是追加 PR 还是按团队流程发布修复；
5. 在修复验收通过前，不将 B1 标记为正式封存，不进入 B2。

## 6. 是否允许创建 PR

**否（当前状态）**。修复 C03 并通过重新验收后，才建议用户授权创建/更新 PR。本轮不自动创建、不合并 PR。

## 7. 下一阶段

```text
修复 C03（会话归档异步写入）
        ↓
重新验收 G11 + C01/C02/C04/C05 + 全量/tsc/build
        ↓
用户授权 PR
        ↓
用户人工合并
        ↓
main Commit / Tree 核对
        ↓
E5.2-B1 封存
        ↓
E5.2-B2（仅在封存后）
```
