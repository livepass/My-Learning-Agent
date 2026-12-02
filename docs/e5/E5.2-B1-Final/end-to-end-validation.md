# E5.2-B1-Final — 真实生产端到端与浏览器验收

所有 Provider 均为**确定性 Mock Provider**。本轮结论为

```text
ENGINEERING_FUNCTIONAL_VALIDATION
```

即工程功能链路验证，**不是**真实模型教学有效性证明。

## 1. E01 完整教学到作答链

`apps/learning-agent/src/e52-b1f-specialized.test.ts`（E01 用例）与 `assets/http-tests/specialized-http.txt`，全部通过真实 HTTP 与真实会话记录：

```text
合法 M1（服务端 origin_event_id 创建证明）
  → /api/chat/stream 针对性教学（learning_action.misconception_id）
  → confirmTurnPersistence 确认回复已持久化
  → 服务端写入 teaching_offer（GET repair-target 可读）
  → POST repair-target 仅回显 teaching_offer_id
  → /questions/generate（intent=misconception_verification）
  → Provider 输入包含 M1 描述与验证目标
  → commitQuestion 在同一记录锁内冻结 M1
  → /learning/attempts 正式作答
```

逐项身份一致：`offer.misconception_id === m1`；`question.repair_target.misconception_id === m1`；`question.repair_target.description === D1`；`question.verification.description === D1`；`attempts[0].question_id === question.question_id`。

同时确认：

- 作答后画像中 M1 的 `evidence_ids` 仍为 1，**未生成 B3 正式误区关联证据**；
- 未修改误区修复状态推进算法（active → repairing、自动 resolved 等均未触碰）；
- 未提前宣称误区已修复。

## 2. E02 同知识点双误区隔离

同一课程、同一知识点下两个均合法可信的误区 M1（「把浅拷贝当成深拷贝」）与 M2（「认为赋值会复制对象」）：

- M1 教学后，用同一 `offer_id` 在 body 中声称 M2 → 409 `teaching_offer_target_mismatch`；
- 合法开始 M2 新教学 → 产生不同的 `offer_id`，目标为 M2，M2 邀请与题目可正常生成；
- 旧 M1 邀请再被接受 → 409 `teaching_offer_mismatch`；
- 生成期间切换（E04/C04）→ 旧 M1 请求 409，题目数 0。

证据：`assets/http-tests/specialized-http.txt`、`assets/concurrency/concurrency-barriers.txt`。

## 3. E03 历史来源保守降级

历史记录只有首条候选引用、没有 `origin_event_id`：

- `GET /api/learner/profile` 可读到该记录，描述与 ID 保持；
- 人工状态/策略管理保持兼容（P08）；
- 普通学习仍可进行：历史误区教学请求返回 200，教学按普通学习降级执行；
- **不产生正式验证邀请**：`teaching_offer` 为空，伪造 handle 返回 409 `teaching_offer_missing`。

证据：`assets/http-tests/specialized-http.txt`（E03）、浏览器 S3 截图 `03-history-downgrade.png`。

## 4. E04 异步 offer 切换

真实 HTTP + 确定性 Provider 屏障：M1 生成开始 → M2 教学完成并接受新邀请 → 释放 M1 生成 → M1 请求 409，账本及题目记录无错误新增。详见 `generation-commit-consistency.md`。

## 5. E05 普通学习完整回归

覆盖普通 AI 教学、普通验证邀请语义、普通出题、普通作答、原有反馈与既有正式学习证据。定向回归 43 文件 / 851 用例零失败；`server.e51-*`、`server.learning-*`、`PracticePage.test.tsx`（89 例）等均通过。普通题目不带 `repair_target`、不带 `verification`，作答 200。

## 6. E06 恢复及历史快照

- 教学完成事实与邀请来源持久化在 `teaching_offer`（含 `teaching_execution_id` / `teaching_session_id` / `teaching_completed_at`），重启后 `GET` 仍可读（V01/V11）；
- 正式题目保存冻结目标，服务重启后一致（`server.e52-b1-verification.test.ts` Q12/A06）；
- 误区随后发生合法变化（失效/删除）不改写历史题目目标（同上）；
- 浏览器刷新/重新打开会话后目标仍可读（S5）。

## 7. 浏览器验收（第十节五个场景）

脚本：`assets/browser/run.mjs`；原始记录：`assets/browser/browser-run.txt`；结构化结果：`assets/browser/browser-summary.json`；截图 8 张。本机 Chrome + Playwright，headless。

| 场景 | 步骤 | 结果 |
|---|---|---|
| 一 正式误区教学 | S1：从误区修复入口进入 AI 学习，页面展示具体教学目标，点击「开始针对性学习」，教学完成后出现服务端验证邀请，并核对 `GET repair-target` 的 M1 目标 | PASS |
| 一 教学失败 | S1b：Provider 500 造成教学失败，页面不出现任何验证邀请 | PASS |
| 二 点击验证邀请 | S2：真实点击「进行验证练习」→ 应用内导航到练习页 → 真实点击「开始验证练习」触发出题（脚本未预构造题目）→ 验证块显示 M1、不含 M2、DOM 无内部 ID/handle、作答区可输入 | PASS |
| 三 来源未知降级 | S3：历史误区不产生正式验证标签，普通学习仍可用 | PASS |
| 四 普通流程兼容 | S4：普通 AI 教学回复正常、无正式邀请；普通练习页无验证块 | PASS |
| 五 恢复与移动端 | S5：重新打开会话冻结目标仍可读；全新会话用伪造 `offer_id` 点击后不产生任何带 `repair_target` 的题目、真实会话记录不变 | PASS |
| 五 移动端 | S5b：390px 视口验证块可见、无横向溢出 | PASS |
| 五 页面错误 | S5c：全程 `pageerror` 为空 | PASS |

```
SUMMARY {"scenarios":8,"failures":0}
```

截图：`01-teaching-invitation.png`、`01b-teaching-failed.png`、`02-practice-verification.png`、`03-history-downgrade.png`、`04-ordinary-practice.png`、`05a-recovered-target.png`、`05b-forged-url.png`、`05c-mobile-390.png`。

浏览器验收同时暴露并促成两处真实生产修复：`navigation.ts` 的 handle 交接参数缺失（点击邀请后练习页降级普通出题），以及 `sessions.ts` 正式验证题的知识点标签应来自服务端 L1（Q05）。两处修复后 8/8 通过。

## 8. 未做的事情

- 没有生成 B3 正式误区关联证据；
- 没有实现 B2 针对性诊断与评分、B4 推荐、E5.2-C/D/E；
- 没有修改掌握度/稳定性/可提取性算法、证据权重或阈值、推荐优先级、复习资格、调度系统、全局 AppShell、Provider 配置或真实用户数据。
