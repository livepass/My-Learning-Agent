# 持久化完整性

原始数据：`assets/reproduction-{before,after}/F03-*.json`、
`apps/learning-agent/src/learning/diagnostic-persistence.test.ts`（16 例）。

## 1. 统一绑定规则

`contracts.ts` 的两条函数是三处边界的唯一规则来源。

### `validateQuestionDiagnosticBinding`

```
有 diagnostic_plan 时：
  repair_target 必须存在且合法
  plan.misconception_id            === repair_target.misconception_id
  plan.target_description_snapshot === repair_target.description
  plan.question_id                 === question.question_id
  plan.question_version            === question.question_version
  plan.question_kind               === question.kind
```

### `validateDiagnosisBinding`

```
diagnosis.diagnostic_version === plan.diagnostic_version
diagnosis.misconception_id    === plan.misconception_id
diagnosis.question_id         === attempt.question_id
diagnosis.question_version    === attempt.question_version
diagnosis.attempt_id          === attempt.attempt_id
diagnosis.answer_sha256       === sha256(attempt.answer)
```

两者都返回 `{ok, reason}` 而不是抛错，由调用方决定错误类型。

## 2. 三个边界

| 边界 | 位置 | 失败 |
|---|---|---|
| 题目提交 | `question-service.ts` 步骤 6b | 422 `diagnostic_plan_mismatch`，不写题目 |
| 记录读回 | `record-store.ts` `validateRecord` | `RECORD_CORRUPT` |
| 评分快照 | `answer-service.ts` `evaluateAttempt` | 409 `learning_state_invalid`，不进入评分 |

第三条针对的是 `attempt.question` 这份冻结快照：记录读回只校验 `questions[]`，评分
读的是 attempt 自带的那一份，所以两处都要校验。

## 3. F03-01…F03-14

| 编号 | 场景 | 结果 |
|---|---|---|
| F03-01 | 合法普通历史题 | 正常读取 |
| F03-02 | 合法 B1 历史验证题 | 正常读取（B1 四套件覆盖） |
| F03-03 | 合法 B2 专项验证题 | 正常读取 |
| F03-04 | 有计划、缺 repair_target | `RECORD_CORRUPT` |
| F03-05 | 误区 ID 不一致 | `RECORD_CORRUPT` |
| F03-06 | 题目 ID 不一致 | `RECORD_CORRUPT` |
| F03-07 | 题目版本不一致 | `RECORD_CORRUPT` |
| F03-08 | question_kind 不一致 | `RECORD_CORRUPT` |
| F03-09 | 目标描述快照不一致 | `RECORD_CORRUPT` |
| F03-10 | 不支持的计划版本 | `RECORD_CORRUPT` |
| F03-11 | 作答冻结题目与计划绑定异常 | 409，不继续评分 |
| F03-12 | 诊断身份或 answer 哈希不一致 | `RECORD_CORRUPT`（三例：哈希、attempt_id、误区 ID） |
| F03-13 | 进程重启后合法诊断恢复 | 保持原记录 |
| F03-14 | 已完成评价幂等重放 | 不重复生成诊断 |

## 4. 历史兼容

- 普通历史题没有 `diagnostic_plan`：绑定函数直接返回 ok，不触碰记录。
- B1 历史验证题没有 `diagnostic_plan`：同样直接放行，按普通题处理。
- 历史普通评价没有 `diagnosis`：`validateDiagnosisBinding` 不被调用。
- 已有诊断计划结构损坏：受控拒绝，不读成「没有计划」。

## 5. 已知限制（如实登记）

旧记录里没有字段能区分「B1 历史验证题（本来就没有计划）」与「被人为删除了计划的
新题」。本轮没有为此新增版本标记或迁移：

- 不补造历史计划；
- 不为区分历史记录而重新生成计划；
- 只在计划**存在**时校验其完整性。

这意味着「有人删掉一条 B2 题的 `diagnostic_plan`」无法在读取时被发现。该风险已登记，
不在本轮扩大迁移范围。
