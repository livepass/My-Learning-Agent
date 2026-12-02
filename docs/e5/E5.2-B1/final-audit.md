# E5.2-B1：最终说明

## 1. 本轮交付

服务端权威误区目标贯穿：画像 → 权威解析 → 教学上下文 → 邀请（offer）→ 验证请求 → 题目冻结 → 作答。

| 层 | 文件 | 作用 |
| --- | --- | --- |
| 来源安全 | `memory/learner/misconception-identity.ts`、`auto-profile.ts`、`profile-updater.ts`、`types.ts` | `origin_event_id` 创建标记；引用/创建标记不可由画像更新改写；课程归属不可声明 |
| 目标解析 | `learning/repair-target.ts`（新） | 调用 B0 权威入口，补生命周期契约与快照；offer 摘要与再校验 |
| 教学 | `learning/action-context.ts` | 行动意图接受候选、返回确认目标、上下文写入教学目标 |
| 邀请 | `server/routes/sessions.ts` `POST …/learning/repair-target` + `learning/record-store.ts` `setPendingRepairTarget` | 目标落库（不推进检查点）、`offer_id` 绑定会话 |
| 出题 | `learning/question-request.ts`、`question-service.ts` | `intent: misconception_verification` + `repair_offer_id`；出题前与提交前两次校验；冻结目标 |
| 作答 | `learning/contracts.ts`（既有严格解析） | 提交体不接受目标字段 |
| 展示 | `learning/contracts.ts` `publicQuestion`、前端 `PracticeQuestionCard`/`LearnPage`/`LearningActionSummary` | 只展示目标描述 |

## 2. 未修改（冻结范围）

掌握度/稳定性/可提取性算法、证据权重与阈值、`active → repairing` 规则、自动 `resolved`、推荐优先级、
复习资格、长期计划、调度、AppShell、Provider 配置、真实用户数据：**均未改动**。
未实现 B2 评分、B3 证据写入、B4 推荐、E5.2-C/D/E。

`A20-F5`、B0 的跨存储窗口、历史污染统计、多进程压力测试继续保留为非阻塞技术债。

## 3. 已知限制

1. **跨存储窗口**：L1 画像与每会话学习记录分属不同所有者。出题前与提交前各校验一次，仍不构成跨存储事务。
2. **B1 之前的来源判定**：没有 `origin_event_id` 的历史记录沿用 B0 的“首条引用”规则；本轮不回填、不推断。
3. **引用不可人工修改**：`evidence_ids` 由服务端独占，删除历史污染引用需要独立的人工修复流程。
4. **未验证的历史归因**：无法确认课程归属的知识点（`course_unverified`）不能进入正式流程。
5. **真实模型效果**：浏览器验证使用确定性 Provider，只证明工程链路；教学有效性属于 B2/E5.2-D。
6. **前端刷新**：练习页不把会话放进地址，刷新后回到“打开会话”状态（既有行为，未在 B1 改动）；
   重新打开会话后目标完整。
7. 真实用户历史污染统计、多进程压力测试未执行。

## 4. 与 B0 的关系

B0 的统一入口被完整复用（`resolveTrustedMisconceptionTarget` / `assertTrustedMisconceptionTarget`），
本轮只在其上补了「生命周期」与「快照/邀请」两层，并把 B0 登记的“引用顺序即来源”弱点在 B1 侧封住
（`origin_event_id`），未重写身份、歧义或课程规则。
