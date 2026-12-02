# E5.2-B1：VerificationOffer 接入

## 1. 修复前

`VerificationOffer` 只存在于前端（`LearnPage.tsx`）：教学成功后写入组件状态
`{conceptId, courseId, reasonCode, sessionId}`，点击后跳转练习页，练习页重新读取行动上下文并
发起**普通** `application` 出题。服务端没有“本次验证针对哪条误区”的任何记录。

## 2. 接入后的链路

```
教学点击（携带 action_misconception_id 候选）
  → resolveLearningAction：服务端确认目标 repair_target
  → 教学上下文写入目标
  → 教学成功后前端 VerificationOffer 携带 repair_target（描述用于展示）
  → 点击“开始验证”跳转练习页，URL 带上 misconception_id（仍是候选）
  → 练习页先 POST repair-target 重新确认，拿到 offer_id
  → 出题请求带 intent + repair_offer_id（不含目标本身）
```

## 3. 一致性校验（服务端）

| 检查 | 位置 | 失败 |
| --- | --- | --- |
| 邀请（offer）属于当前会话 | `offer_id` 以会话 id 参与摘要 | `repair_target_changed` |
| 邀请属于当前课程 | 行动上下文与出题门禁都读会话绑定 | `course_mismatch` / `repair_target_course_mismatch` |
| 知识点一致 | 门禁比较 `offer.concept_id` 与请求 `concept_id` | `repair_target_concept_mismatch` |
| 误区一致 | 门禁比较 `offer.offer_id` 与请求 `repair_offer_id` | `repair_target_changed` |
| 模型不能替换目标 | 请求体没有目标字段；未知字段被严格解析拒绝 | 400 `invalid_request` |
| 普通邀请不能被升级 | 没有 offer 的 `misconception_verification` 请求 | `repair_target_missing` |

## 4. 目标切换

学习者改选另一个误区时：行动上下文重新确认 → 新的 `offer_id` 写回会话记录（覆盖旧的 pending 目标）。
带旧 `offer_id` 的出题请求会被拒绝（`repair_target_changed`），不会混用旧目标。

## 5. 验收

| 编号 | 场景 | 测试 | 结果 |
| --- | --- | --- | --- |
| V01 | 普通教学生成邀请 | `B110` + 既有 E5.1 套件 | PASS（无目标、无修复文案） |
| V02 | 正式误区教学生成邀请 | `E01/Q01/V02` | PASS（邀请携带目标描述） |
| V03 | 模型替换误区 ID | `Q04/V03/V05` | PASS（请求体无该字段 → 400） |
| V04 | 模型替换知识点 | `Q04` 的 otherConcept 断言 | PASS（409） |
| V05 | 客户端伪造修复类型 | `Q04/V03/V05` | PASS（缺 offer → 400；错 offer → 409） |
| V06 | 当前课程变更 | `E02/V06` + `V06` revalidation 用例 | PASS |
| V07 | 教学目标切换 | `E02/V06` | PASS（旧 offer 被拒） |
| V08 | 会话恢复 | `Q12/A06` | PASS（公开状态仍带 `verification.description`） |
