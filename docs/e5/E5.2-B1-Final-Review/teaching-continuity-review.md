# F02 教学目标与权威邀请连续性 — 独立审查

## 判定：PASS（有产品约束）

独立脚本 `assets/reproduction/review-http.mjs`，真实 HTTP + 真实会话记录 + 确定性 Provider；结果 `assets/reproduction/http-results.json`。

## 1. V 组结果

| 编号 | 场景 | 实际结果 | 结论 |
|---|---|---|---|
| V0 | M1 教学完成 → 正常 M1 验证 | 教学 200/done；邀请 `target = m1`、有 `teaching_completed_at`；接受 200；出题 200；冻结 M1；作答 200 | PASS |
| V1 | M1 教学后客户端改 M2 | 409 `teaching_offer_target_mismatch` | PASS |
| V2 | 未教学直接要邀请 | 邀请为空；409 `teaching_offer_missing` | PASS |
| V3 | 教学失败（Provider 500） | 教学未 done；邀请为空；无残留 `pending_teaching_target` | PASS |
| V4 | 跨会话使用邀请 | 409 `teaching_offer_mismatch`（产品共用同一会话，见下） | 约束 |
| V5 | 跨课程使用邀请 | 409 `teaching_offer_mismatch`；该邀请确实属于另一课程 | PASS |
| V6 | 其他学习者/不存在会话 | 404（单学习者系统，不存在会话被拒） | PASS |
| V7 | 伪造 `offer_id` | 409 `teaching_offer_mismatch` | PASS |
| V8 | 同一邀请重复接受 | 200；不产生第二个目标；题目重放 `created: false`、同题 | PASS |
| V9 | 教学回复没有成功持久化 | 由 V3 的失败路径覆盖；代码条件为 `outcome.type === "completed" && persistence.persisted`，未单独构造 abort | 部分覆盖 |

## 2. 生产链路核对

| 环节 | 代码位置 | 结果 |
|---|---|---|
| 教学候选 | `server/learning-action-channel.ts`（加载账本，B0 权威入口） | 只接受可信目标 |
| 教学开始 | `server/routes/chat.ts` `beginTeachingTarget`（`state.turnId`） | `pending_teaching_target` |
| 教学完成 | `chat.ts` `confirmTurnPersistence` 后 `completeTeachingTarget` | 只有 completed + persisted 才生成 `teaching_offer` |
| 失败/中止 | `chat.ts` catch / non-completed → `abandonTeachingTarget` | 无邀请 |
| 邀请读取 | `GET /api/sessions/:id/learning/repair-target` | 只读持久化 `teaching_offer` |
| 邀请接受 | `POST .../repair-target` 只接受 `teaching_offer_id` | 目标/知识点/课程/会话全部与存储邀请比对 |
| 出题 gate | `sessions.ts` 要求 `teaching_offer.offer_id === pending.offer_id === request.repair_offer_id` | 旧邀请不能出题 |
| 交接 | `web/.../navigation.ts` 写入/清除 `action_repair_offer_id` | 浏览器 S2 真实点击通过 |

## 3. V4 产品约束

当前实现要求 `teaching_offer.teaching_session_id === 当前会话`。产品实际路径是 LearnPage 与 PracticePage 共用同一会话（`LearnPage` 教学后保留 session，点击邀请在同一会话进入练习页），浏览器 S2 已证明该路径可用。跨会话转移邀请没有产品入口，服务端一律拒绝。

这满足"不能错误替换"，但不满足任务书 V4 字面上的"合法跨会话交接仍保持 M1"。登记为限制 L12；若产品要求跨会话练习，需要新增明确的交接契约并重新验收 G09。

## 4. 修复前后对照

修复前（父提交独立复现）：M1 教学后改用 M2 返回 200 并冻结 M2；未教学也能建立 offer。修复后：409 + 邀请缺失。证据 `assets/reproduction/baseline-results.json`。

## 5. 结论

F02 的核心连续性（教学完成事实 → 服务端邀请 → 同一目标 → 冻结题目）成立；目标替换、跨课程、伪造、未教学、失败教学均被拒绝。跨会话交接为产品约束，需用户确认是否接受。
