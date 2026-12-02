# E5.2-B1：正式验证请求、题目冻结与作答保护

## 1. 请求

`POST /api/sessions/:id/learning/questions/generate`

```jsonc
{
  "concept": "Python 变量赋值与复制",
  "concept_id": "concept_…",
  "request_id": "req_…",
  "expected_revision": 1,
  "allow_model_fallback": true,
  "intent": "misconception_verification",
  "repair_offer_id": "rto_…"
}
```

服务端从不接受目标本身；目标来自会话记录里的 `pending_repair_target`。

## 2. 三次校验

| 时机 | 检查 |
| --- | --- |
| 出题前（模型调用之前） | 读会话记录 → offer 存在且 `offer_id` 匹配 → 知识点匹配 → 课程匹配 → `revalidateRepairTarget`（B0 `require_trusted` + 生命周期 + 描述快照一致） |
| 生成之后、提交之前 | 再次读画像与账本并 `revalidateRepairTarget`；失败则不提交 |
| 提交 | `toLearningQuestion` 只采用服务端确认的 target，`GeneratedQuestion` 不参与 |

不声称跨存储原子性：L1 画像与每会话记录属于不同所有者，第二次校验只缩小窗口。

## 3. 冻结

```ts
question.repair_target = { …target }        // 不可变快照
```

- `LearningSessionRecord.questions[]` 追加写入，从不覆盖历史题目；
- `commitQuestion` 幂等：同 `request_id` 同指纹重放返回原题，不同指纹冲突；
- 公开投影只暴露 `question.verification.description`（不含 id / 账本 / 可信分类）。

## 4. 作答保护

`parseAttemptSubmission` 只接受 `attempt_id` / `question_id` / `question_version` /
`expected_revision` / `answer`；任何额外字段（`misconception_id`、`concept_id`、`course_id`）→ 400。
目标在作答阶段是不可变的：评分与证据适配器读取 `question.repair_target`，不读请求声明。
本轮不写误区关联证据（A08 断言账本引用数量不变）。

## 5. 验收

| 编号 | 场景 | 测试 | 结果 |
| --- | --- | --- | --- |
| Q01 | 合法邀请生成正式题目 | `E01/Q01/V02` | PASS |
| Q02 | 冻结目标与邀请一致 | 同上 | PASS（描述/身份/课程逐项断言） |
| Q03 | 生成器返回其他误区 ID | 设计保证（`toLearningQuestion` 只取服务端 target）+ `Q02` | PASS |
| Q04 | 请求携带其他误区 ID | `Q04/V03/V05` | PASS（400） |
| Q05 | 出题前目标失效 | `E05/Q05` | PASS（409 `not_found`，无题目） |
| Q06 | 异步生成期间失效 | `Q06`（provider 屏障，确定性顺序） | PASS（409，`questions` 为空） |
| Q07 | 课程绑定变化 | `E03/Q07` | PASS |
| Q08 | 普通题目生成 | `Q08/A07` | PASS（无目标） |
| Q09 | 旧题目读取 | `Q08/A07` + 既有 C1 套件 | PASS |
| Q10 | 重新生成不覆盖历史 | `Q11` + 追加式存储 | PASS（重放返回原题；检查点禁止第二题直到上一题完成） |
| Q11 | 重复请求 | `Q11` | PASS |
| Q12 | 重启后读取 | `Q12/A06` | PASS（记录与公开状态都保留） |
| A01 | 正常作答 | `A01–A05/A08` | PASS |
| A02 | 替换 misconception_id | 同上 | PASS（400） |
| A03 | 替换 concept_id | 同上 | PASS（400） |
| A04 | 替换 course_id | 同上 | PASS（400） |
| A05 | 替换题目版本 | 同上 | PASS（409） |
| A06 | 目标记录后失效 | `Q12/A06` | PASS（快照保留） |
| A07 | 普通题目作答 | `Q08/A07` | PASS |
| A08 | 不提前写误区证据 | `A01–A05/A08` | PASS（`evidence_ids` 仍为 1 条创建引用） |
