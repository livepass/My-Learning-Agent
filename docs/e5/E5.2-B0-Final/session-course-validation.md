# E5.2-B0-Final 会话与课程归属

日期：2026-12-01
覆盖：F01、BF01–BF10、真实 Agent 延伸路径

---

## 1. 权威解析链

```text
record_learning_evidence.execute(ctx)
  → ctx.sessionManager.getSessionFile() 的文件名          ← 运行时上下文，非模型参数
  → learning-extension.resolveSessionCourse(sessionId)
      ├─ 会话文件不存在 / 名称不安全       → { unavailable }
      ├─ resolveCourseContext(courseStore) 抛错/不可读 → { unavailable }
      ├─ 无绑定                             → { unclassified }
      ├─ 课程 archived/paused/completed     → { unavailable }
      └─ 绑定课程 in_progress               → { course, courseId }
  → event.evidence.course_id = courseId（服务端写入）
  → event.context.session_id = evidence.session_id = 真实会话
  → recordEventAndUpdateProfile(validate)
      ├─ 去重命中 → 直接返回 duplicate（合法重放不受影响）
      └─ 锁内：再次 resolveSessionCourse，必须与提交时一致
               → assertMisconceptionEvidenceTarget(profile, evidence, { events, allow_unknown })
```

模型可声明但没有决定权：

| 模型输入 | 处理 |
|---|---|
| `session_id` 参数 | 关联误区时被运行时会话覆盖（BF03） |
| 额外 `course_id` 字段 | 工具 schema 无此字段，不会进入证据（BF04） |
| 知识点/误区 ID | 仍需通过身份、归属、来源校验 |

## 2. BF01–BF10 实际结果

文件：`memory/learner/misconception-identity.tool.test.ts`（10 用例，真实工具 + 运行时 ctx）

| 编号 | 场景 | 结果 |
|---|---|---|
| BF01 | 课程 A 会话 → A 误区 | 写入 1 条；`evidence.course_id=course_a`、`session_id` 为真实会话；状态 `repairing` |
| BF02 | 课程 A 会话 → B 误区 | `MISCONCEPTION_COURSE_MISMATCH`，账本无新增 |
| BF03 | 模型伪造 `session_id` | 解析器只收到真实会话（两次调用都是 `s1.jsonl`），证据会话为 `s1.jsonl` |
| BF04 | 参数附送 `course_id=course_b` | 证据课程仍为 `course_a` |
| BF05 | 未绑定会话 → 课程误区 | `MISCONCEPTION_COURSE_REQUIRED`，账本无新增 |
| BF06 | 绑定不可读 / 无运行时会话 | `MISCONCEPTION_SESSION_UNAVAILABLE` / `MISCONCEPTION_SESSION_REQUIRED`，均无写入 |
| BF07 | 执行中绑定改为课程 B | `MISCONCEPTION_SESSION_CHANGED`，无写入 |
| BF08 | 能力关闭 | 返回 disabled，账本无写入 |
| BF09 | 无误区 ID 的普通证据 | 正常写入，无 `course_id`，行为不变 |
| BF10 | 合法重放 | 第二次 `duplicate`，账本仍 1 条 |

## 3. 真实 Agent 路径

`agent/teaching-entry-agent.test.ts` 的脚本化 AgentSession 已改为**文件会话 + 课程绑定**：

```text
第一轮教学（未绑定阶段）→ 诊断题
绑定会话到课程 A
第二轮学生作答 → record_learning_evidence
  → 断言证据 course_id = 课程 A、session_id = 会话文件名
  → 误区状态 repairing
```

该用例同时验证：工具是在真实 `AgentSession` 的执行上下文里拿到会话的，而不是从工具参数拿到的。旧夹具使用 `SessionManager.inMemory`（无会话文件、无身份），新契约下会被正确拒绝，因此改用文件会话是必要的夹具升级，不是放宽断言。

## 4. 原子性与跨存储边界

| 关注点 | 处理 |
|---|---|
| 学员库内身份变化 | `validate` 在 `withMutex` 内、append 之前执行（B0 已建立） |
| 课程绑定变化 | 提交前再次解析；不一致 → `MISCONCEPTION_SESSION_CHANGED` |
| 账本读取 | 存储在锁内读取并把 `events` 传给 `validate`；`loadEvents` 会重入同一互斥，已避免 |
| 跨存储原子性 | **未声称成立**。课程库与学员库是两个事务域；当前实现把窗口缩到“提交瞬间”，并在代码注释中明确这一限制 |
| 幂等 | 去重判断在校验之前；合法重放不触发新的绑定校验（BF10） |

## 5. 行为变化与限制

| 场景 | 行为 |
|---|---|
| 未绑定课程的历史会话 | 普通学习证据照常；**误区关联被拒绝**（保守契约） |
| 内存会话（无文件） | 无法关联误区（无会话身份） |
| 归档/暂停/已完成课程 | 拒绝新的误区关联 |
| 已绑定课程但概念状态未绑定课程 | 允许（课程来自会话；首条证据本来就没有状态） |
| 概念已属于其他课程 | 拒绝（`MISCONCEPTION_COURSE_MISMATCH`） |

## 6. 未验证

- 真实模型会话（Provider 403，未执行）；
- 课程绑定在提交瞬间被另一进程修改的极端竞态（单进程 mutex 下已覆盖 BF07 的“两次解析不一致”）；
- 多进程写同一学员目录（既有 writer lock 负责，本轮未构造）。
