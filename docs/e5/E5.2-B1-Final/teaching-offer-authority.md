# E5.2-B1-Final F02 — 教学完成与服务端 VerificationOffer 权威绑定

## 1. 修复前链路审查与复现

B1 的 `VerificationOffer` 主要是 `LearnPage.tsx` 的前端组件状态；点击验证时通过 URL 传 `misconceptionId`，练习页调用 `POST /api/sessions/:id/learning/repair-target` 用候选 ID **重新**建立正式目标。这能验证候选本身合法，但无法证明它就是刚刚完成教学的原始目标。

`assets/before-fix/repro.txt`（真实 HTTP）：

```
[R02-client-switch] {"teaching_status":200,"m1_offer":"misc_v2_f26b…","m2_status":200,
  "m2_offer":"misc_v2_5a9d…","generate_status":200,"frozen":{... "misconception_id":"misc_v2_5a9d…"}}
[R02-offer-without-teaching] {"status":200,"misconception":"misc_v2_f26b…"}
```

R02 结论：**风险复现**。同一知识点下 M1 教学后客户端可改用 M2 建立正式邀请并生成 M2 验证题；**完全没有教学**也能建立被称为教学后验证的正式 offer。

## 2. 设计原则与权威教学上下文

明确区分「确认某个可信误区作为教学候选」与「确认某次教学已完成并生成对应验证邀请」，前者不自动产生后者。

教学上下文由服务端保存，包含：教学所属会话（`teaching_session_id`）、课程（目标快照 `course_id`）、本次教学执行标识（`teaching_execution_id`，stream 路径即 `state.turnId`）、权威误区目标快照（`MisconceptionRepairTarget`）、以及是否已完成并持久化（`teaching_completed_at`）。

新增类型（`apps/learning-agent/src/memory/learner/types.ts`）：

```text
TeachingVerificationClaim extends MisconceptionRepairOffer
  + teaching_execution_id, teaching_session_id      // 进行中的教学，单独存在不产生邀请
TeachingVerificationOffer  extends Claim
  + teaching_completed_at                          // 仅在教学成功且历史确认后写入
LearningSessionRecord.pending_teaching_target / teaching_offer
```

## 3. 生产链路（按执行顺序）

| 环节 | 代码位置 | 行为 |
|---|---|---|
| 教学候选解析 | `server/learning-action-channel.ts` | 对 `intent.misconception_id` 额外 `loadEvents()`，用 `require_trusted` 解析出 `target`；普通聊天不增加账本 IO |
| 目标进入教学上下文 | `server/routes/chat.ts` | `beginTeachingTarget(sessionId, { executionId: state.turnId, target })`，在模型调用前写入 `pending_teaching_target` |
| 教学状态机 | `learning/record-store.ts` | `beginTeachingTarget` / `completeTeachingTarget` / `abandonTeachingTarget`；`validateTeachingOffer` 校验结构，claim 无完成时间，offer 必须有完成时间 |
| 完成判定 | `server/routes/chat.ts` | 复用 E5.1-R2 `confirmTurnPersistence()`：仅当 `outcome.type === "completed" && persistence.persisted` 才 `completeTeachingTarget`；error / aborted / 未确认持久化一律 `abandonTeachingTarget` |
| 邀请产生 | `learning/repair-target.ts` | `teachingOfferId(sessionId, executionId, target)` 把执行 ID 纳入摘要，两次同目标教学得到不同邀请；`withTeachingOffer()` 生成 claim |
| 服务端读取 | `server/routes/sessions.ts` | `GET /api/sessions/:id/learning/repair-target` 只读持久化 `teaching_offer` 并只投影展示字段（不含 `teaching_execution_id`） |
| 客户端回显 | `web/.../LearnPage.tsx`、`web/.../api/learning.ts` | 教学成功后 `getTeachingVerificationOffer(sessionId)` 读回服务端邀请；卡片只保存 `offerId` 与目标快照，`fresh.repair_target.misconception_id` 必须与邀请一致才显示 |
| 练习交接 | `server/routes/sessions.ts` | `POST .../repair-target` **只接受 `teaching_offer_id`**；校验邀请存在、属于当前会话、`course_id` 与实时课程一致；请求里重复的 `misconception_id`/`concept_id`/`course_id` 若与存储邀请不一致则 409 `teaching_offer_target_mismatch`；再用 `revalidateRepairTarget()` 复查资格 |
| URL 交接 | `web/.../action-intent.ts`、`web/.../shell/navigation.ts` | `ACTION_OFFER_PARAM` 只携带 handle；本轮修复了 `setActionIntent`/`clearActionIntent` 未写入/未清除该参数与 `ACTION_MISCONCEPTION_PARAM` 的缺陷，使 handle 真正跨页面存活且不会残留 |
| 目标切换 | `server/routes/sessions.ts` | 新的教学完成会替换 `teaching_offer`；旧 `offer_id` 再被接受返回 409 `teaching_offer_mismatch`，出题 gate 还要求 `teaching_offer.offer_id === pending_repair_target.offer_id === request.repair_offer_id` |

`server.ts` 把 `learningRecordStore` 注入 chat 路由上下文。非 stream `/api/chat` 路径仍沿用运行时回复成功后持久化的既有语义；**正式教学邀请的权威完成判定以 stream 路径的 `confirmTurnPersistence` 为准**，这也是浏览器与真实 HTTP 验收使用的路径。

## 4. V 组验收（真实 HTTP，断言型）

`apps/learning-agent/src/e52-b1f-specialized.test.ts` + `assets/http-tests/specialized-http.txt`：

| 编号 | 结果 |
|---|---|
| V01 | 真实 M1 教学完成 → 服务端产生 M1 邀请，`teaching_completed_at` 存在，claim 已清除，重启后仍可读 |
| V02 | 无教学 → 邀请为空，POST 伪造 handle → 409 `teaching_offer_missing` |
| V03 | Provider 500 导致教学失败 → 无邀请、无残留 claim |
| V04 | 同知识点 M1/M2：用 M1 邀请的 body 声称 M2 → 409 `teaching_offer_target_mismatch` |
| V05/V06 | 替换 `concept_id` / `course_id` → 409 `teaching_offer_target_mismatch` |
| V07 | 不存在的 `offer_id` → 409 `teaching_offer_mismatch` |
| V08 | 其他会话邀请 → 409 `teaching_offer_mismatch` |
| V09 | 同会话先教 M1 再教 M2 → 两个不同邀请，各自目标正确；旧邀请 409，新邀请 200 |
| V10 | 普通教学（无候选）→ 无邀请 |
| V11 | 重启 + 伪造 handle → 邀请事实不变，仍拒绝 |
| V12/V13 | 教学会话内进入练习，`E01` 证明邀请 → 冻结题目 → 作答可追溯 |
| V14 | 普通出题/作答无回归（`server.e52-b1-verification.test.ts` Q08/A07） |

V04、V09、V12 均使用真实生产 HTTP，且 M1/M2 在**同一课程、同一知识点**下（不是用两门课隔离替代）。

## 5. 修复后对照

`assets/after-fix/repro.txt`：

```
[R02-record-after-teach] … "teaching_offer":{ … "misconception_id":"misc_v2_f26b…",
   "teaching_execution_id":"…", "teaching_session_id":"…", "teaching_completed_at":"…" }
[R02-body-switch] {"status":409,"error":"teaching_offer_target_mismatch"}
[R02-foreign-offer] {"status":409,"error":"teaching_offer_mismatch"}
[R02-offer-without-teaching] {"status":409,"error":"teaching_offer_missing"}
```

## 6. 交接边界与已知限制

- 当前产品架构中 AI 学习与练习共用同一个会话；服务端明确要求 `offer.teaching_session_id === 当前会话`，因此「跨会话转移邀请」不开放，其他会话的邀请一律拒绝（V08）。刷新后邀请事实仍可经 `GET` 读取，但卡片是瞬时 UI 状态，不会凭 URL 虚构。
- 邀请的生命周期保持最小：新的完成教学替换当前邀请，旧邀请不可重放；未引入独立的邀请有效期/消费系统。
- 前端状态不被信任：目标只从持久化邀请读取，客户端携带的任何目标字段只能与邀请一致，不能改写。
