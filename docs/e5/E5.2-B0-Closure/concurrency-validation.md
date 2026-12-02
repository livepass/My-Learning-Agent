# E5.2-B0-Closure：确定性与并发验证（C04）

复用既有 `recordEventAndUpdateProfile()` 与存储内互斥（`withMutex`），**没有**新增第二套锁。
原始日志：`assets/concurrency/`。

---

## 1. 并发验证原则

- 不用随机调度、不用固定 `sleep` 作为唯一依据；
- 顺序由「可控依赖注入」（`resolveSessionCourse` 钩子）与显式 `Promise.all` 决定；
- 只验证真实可能改变目标资格的**合法**操作（课程删除），不新造危险的身份修改接口。

## 2. 实验 A：目标先失效，关联请求随后进入最终校验

场景：会话课程解析作为工具的前置检查（`precheck`），在它与存储提交前校验之间执行一次合法课程删除
（`forgetCourseProfileData`），后者在同一进程内先取得互斥。

| 观测项 | 实际结果 |
| --- | --- |
| 操作开始顺序 | `record_learning_evidence` 前置检查 → 课程删除 → 存储提交 |
| 进入校验顺序 | `["precheck", "invalidated", "commit-check"]`（测试断言该数组） |
| 返回结果 | 拒绝，`MISCONCEPTION_NOT_FOUND` |
| 账本增量 | 0 |
| 目标记录最终状态 | 已随课程删除移除（画像 `misconceptions` 长度 0） |

测试：`misconception-trusted-target.test.ts` › `C03: a target invalidated before commit refuses the link with no ledger row`

## 3. 实验 B：合法关联先提交，目标随后失效

| 观测项 | 实际结果 |
| --- | --- |
| 操作开始顺序 | 关联写入完成并提交 → 课程删除 |
| 返回结果 | 关联成功（`recorded`） |
| 账本增量 | +1；删除后仍为 1 |
| 目标记录最终状态 | 记录被课程删除移除，但账本事件保留 `misconception_id = "misc_a"` |

按既有契约，已提交的历史事实不因目标后续失效而被撤销；删除只清理画像里属于该课程的派生记录。

测试：同上 › `C04: a committed link stays a ledger fact when the target is invalidated afterwards`

## 4. 幂等与冲突

| 编号 | 场景 | 观测 | 测试 |
| --- | --- | --- | --- |
| C01 | 同键相同内容并发 | 两个请求串行化，结果 `["duplicate","recorded"]`，账本 1 条 | `C01 + C02` |
| C02 | 同键不同内容 | 拒绝，`LEARNING_RECORD_CONFLICT`，账本仍 1 条（去重重放在门禁之前，合法重试不会被门禁误杀） | `C01 + C02` |
| C07 | 合法历史重放 | 同 `dedupe_key` 再次执行返回 `duplicate`，账本不增 | `C07 + C08` |
| C08 | 非法失败后恢复 | 歧义目标被拒（账本 0）后，对干净目标的关联成功（账本 1），记录 `evidence_ids` 长度 1 | `C07 + C08` |

并发冲突的既有覆盖（未重复编写）：`misconception-identity.store.test.ts` ›
`W11: concurrent identical writes settle on one recorded event`、
`F05: identity changes under concurrency`（三条），本轮改动后仍全部通过。

## 5. 会话课程绑定变化（C06）

由既有 `misconception-identity.tool.test.ts` › `BF07` 覆盖：前置检查返回 `course_a`、
提交前复查返回 `course_b` 时抛 `MISCONCEPTION_SESSION_CHANGED`，账本不增。
本轮把门禁换成统一入口后该行为不变（复查仍在目标解析之前）。

## 6. 跨存储限制（如实说明）

课程库与学习者库分属不同事务域。本轮保留既有「提交前复查」，并且：

- 前置检查与提交前复查都在同一份学习者画像快照上执行；
- 课程删除在两者之间发生时，提交前复查会看到目标已消失或课程已变化并拒绝（实验 A）。

但**不能**宣称互斥锁提供了跨存储原子性：在「提交前复查通过」到「追加账本」之间仍有极短窗口，
另一进程若在此刻删除课程，本次关联仍会以旧快照写入。该窗口只能靠跨存储事务消除，
本轮明确不做，也不把它当作阻塞项。相关状态只由 `recordEventAndUpdateProfile` 的单一写入路径修改。
