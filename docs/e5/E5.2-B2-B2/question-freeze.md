# 题目与计划共同冻结

原始数据：`server.e52-b2b2-e2e.test.ts`（真实 HTTP）、`assets/end-to-end/*.question.json`、
`assets/end-to-end/isolation.json`、`assets/question-snapshots/`。

## 1. 冻结时机

`generateAndCommitQuestion` 在一次写入中同时提交题目身份与诊断计划：

```
步骤 5   assembleDiagnosticPlan()   服务端写入 misconception_id / question_id /
                                    question_version / question_kind / 描述快照
步骤 6   validateDiagnosticPlan()   结构校验
步骤 6b  validateQuestionDiagnosticBinding()  计划 ↔ 题目 ↔ 验证目标
步骤 7   commitQuestion()           questions[] + checkpoint 同一事务
```

模型只提出三个数组（正确侧指标、误区指标、证据组），其余字段全部由服务端赋值。

## 2. 冻结后的证据

e2e 断言：

| 断言 | 结果 |
|---|---|
| `questions[0].repair_target.misconception_id` == 权威目标 | 是 |
| `questions[0].diagnostic_plan.misconception_id` == 权威目标 | 是 |
| `diagnostic_plan.target_description_snapshot` == 权威描述 | 是 |
| `diagnostic_plan.question_id` == 签发题目 id | 是 |
| `diagnostic_plan.question_kind` == 题目 `kind` | 是 |
| 公开题目响应含 `diagnostic_plan` | 否 |

## 3. 作答副本

`saveAnswer` 把当时的题目深拷贝进 `attempt.question`。此后评分只读这一份（S01），
`questions[]` 只用于身份查找与一致性比较。

## 4. 同知识点不同误区隔离

`assets/end-to-end/isolation.json`：同一 `concept_id`（`concept_assign`）上两个不同的
误区目标：

| 目标 | 题目 `repair_target` | 计划 `misconception_id` | 计划描述 |
|---|---|---|---|
| `misc_b2b2_evidence` | 一致 | 一致 | 赋值会创建独立副本 |
| `misc_b2b2_other` | 一致 | 一致 | 复制会创建完全独立对象 |

两次生成的题目、计划与描述快照各自绑定自己的目标，没有串用。这正是 B1 的
「同知识点 M1/M2 不可替换」在 B2 计划上的延续（B1 四套件覆盖生成期切换保护）。

## 5. 已知限制

两份计划都被删除时无法与历史题区分（`known-limitations.md` 第 3 节）。
