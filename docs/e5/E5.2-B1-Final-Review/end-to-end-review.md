# 端到端与浏览器独立审查

## 1. 正向业务链（V0 / E01）

独立 HTTP 脚本 `assets/reproduction/review-http.mjs`，结果 `http-results.json`：

| 步骤 | 实际值 |
|---|---|
| 针对性教学（M1） | HTTP 200，`done: true` |
| 教学完成后的邀请 | `offer_id: rto_dfc5277c11417fcbae8083fe`，`target: misc_v2_a481…`，`teaching_completed_at` 存在 |
| 接受邀请 | 200 |
| 正式出题 | 200，`created: true` |
| 冻结目标 | `misc_v2_a481…`（M1） |
| 合法重放 | `created: false`，同一题 |
| 正式作答 | 200 |
| B3 关联证据 | `evidence_ids` 仍为 1（未新增） |

教学 → 完成 → 邀请 → 接受 → 生成 → 冻结 → 作答的身份一致。B3 边界成立：作答没有自动写入误区修复证据。

## 2. 负向业务链

| 场景 | 结果 |
|---|---|
| 未教学直接要邀请（V2） | 409 `teaching_offer_missing` |
| 教学失败（V3） | 无邀请、无残留 claim |
| 客户端替换 M2（V1） | 409 `teaching_offer_target_mismatch` |
| 跨会话邀请（V4） | 409 `teaching_offer_mismatch`（产品约束） |
| 跨课程邀请（V5） | 409 `teaching_offer_mismatch` |
| 伪造 handle（V7） | 409 `teaching_offer_mismatch` |
| 生成期间切换 offer（C01） | 409 `repair_target_changed`，题目 0 |
| 课程归档（C02） | 409 `course_mismatch`，题目 0 |
| **会话归档（C03）** | **200，题目 1（缺陷，见 F03 报告）** |
| 删除 M1（C04） | 409 `not_found`，题目 0 |
| 移除创建证明（C05） | 409 `provenance_unknown`，题目 0 |

## 3. 浏览器

独立执行研发脚本（本机 Chrome + Playwright，确定性 fixture）：

```text
SUMMARY {"scenarios":8,"failures":0}
```

| 步骤 | 结果 |
|---|---|
| S1 真实学习页进入 M1 教学，完成后展示服务端邀请 | PASS |
| S1b 教学失败不展示邀请 | PASS |
| S2 点击邀请 → 练习页确认 → 真实出题（非预构造），验证块显示 M1、无 M2、无内部 ID、作答区可用 | PASS |
| S3 历史来源误区不产生正式验证标签 | PASS |
| S4 普通 AI 教学与普通练习无回归 | PASS |
| S5 重新打开会话冻结目标仍可读；伪造 handle 在全新会话不产生带 `repair_target` 的题目；真实记录不变 | PASS |
| S5b 390px 无横向溢出 | PASS |
| S5c 无 pageerror | PASS |

浏览器脚本没有覆盖"生成期间归档会话"，因此 8/8 不能抵消 C03 的失败。

## 4. 结论

正向完整链、普通兼容、浏览器真实路径成立；但负向链存在 C03 的过期提交，端到端"任何写入资格变化都阻止旧请求"不成立。整体判定受 `generation-consistency-review.md` 影响，不因 E2E 正向通过而改变。
