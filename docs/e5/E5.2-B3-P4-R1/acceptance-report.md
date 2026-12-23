# E5.2-B3-P4-R1 验收报告

## 结论：**PARTIAL**

- 工程正确性（F01/F02/F03 + 历史修复 6741b9b）已完成、有测试与浏览器证据。
- 真实模型接入与基础能力（连接、身份、流式教学、结构化出题、普通评分、专项诊断的 negative/partial 判定）已验证。
- 真实模型上的「独立正确 → repairing → 两次 → 建议关闭 → 确认」正向闭环没有拿到证据：验收用例的答案与模型实际出的题不匹配（H 类：验收数据设计问题），重跑又被 auto 模式拦截。R3 主动复核、reactivate 未执行。

---

## 1. 基线

- 分支：`fix/e52-b3-p4-r1-real-model-acceptance`
- 基线：`1f1e9dc`（E5.2-B3-P4）
- 已包含：`70f09ce`、`cd4bf4d`、`1f1e9dc`；`6741b9b` 不在其中（已 cherry-pick，见下）。
- 提交（本任务）：
  - `a4cae05` `fix(learn): keep the course bar on the conversation that is open`（cherry-pick `6741b9b`）
  - `136e72a` `fix(learning): bind a closure confirmation to the repair cycle that produced it`
  - `a274e7d` `chore(agent): log side-channel model usage`

## 2. A02 课程栏回归（6741b9b）

`LearnPage.course-bar.test.tsx` 在 `1f1e9dc` 上 39 例通过但缺「仅切换会话」用例；加载 `6741b9b` 后新增用例通过，共 **40 例通过**。`LearnPage.tsx:75` 的旧快照写法已替换为订阅 `sessionContexts` 并按 `currentSessionId` 取值。

## 3. F01 旧关闭建议身份

**复现**（`learner.misconception-closure.test.ts`，先写测试后改生产代码）：周期 1 产生提案 P1 → 目标负证据使 P1 失效 → 周期 2 产生 P2 → 旧页面携 P1 的页面状态确认：修复前 HTTP 200 `changed=true`，最终 `resolved`。

**修复**：

- `misconception-evidence.ts` 新增 `closureProposalId(item)`：由 `(misconception_id, concept_id, 规范化描述, cycle_started_by_seq, 排序后的 cycle_items)` 派生，不依赖事件 id；`proposal_id` 随证据视图和摘要返回。
- `routes/learner.ts` confirm-closure：请求必须带 `proposal_id`（缺失 400 `invalid_request`）；在 `mutateProfile` 写锁内重算并比对，不一致 409 `closure_proposal_stale`。
- 前端 `MisconceptionCard.tsx` 原样回传 `proposal_id`；`misconception-copy.ts` 的 `canConfirmClosure` 在缺少 `proposalId` 时不显示确认按钮。

**测试**（`learner.misconception-closure.test.ts`，8 例）：F01-01/03/04 跨周期拒绝、F01-11 缺失/伪造拒绝、F01-02 幂等、F01-05 描述变化拒绝、F01-07 人工修改使旧建议失效、F01-08 并发确认只写一次；F02 两例。

## 4. F02 完整性错误期间的关闭保护

**复现**：两独立正确后写入一条摘要损坏行 → 修复前 `proposed_resolved=true` 仍可确认（200 `changed=true`）。

**修复**：`closureProposalId` 在 `integrity_error_seq` 存在时返回 `null`，视图 `proposed_resolved=false` 且无 `proposal_id`；路由对冻结记录返回 409 `closure_not_supported`；`canConfirmClosure` 遇到 `integrityBlocked` 返回 `false`；卡片显示完整性提示、不显示确认按钮。

**已验证**：后端 F02-03/07/08 用例通过；`MisconceptionCard.test.tsx` F02 用例通过；真实浏览器 1280 亮色下冻结卡片只显示提示、没有确认按钮。

## 5. F03 暂不确认

**修复**：`MisconceptionCard.tsx` 的「暂不确认」改为本地收起本轮建议（`dismissedProposalId`），不再 `setEditing(true)`；显示「已暂时收起这条修复建议；它仍然有效。重新查看」；`重新查看`可恢复；新提案 id 出现时不再沿用收起状态。

**已验证**：组件测试 F03 通过；真实浏览器（1280 亮色）点击后：提示框消失、无 `.mla-misconception-editor`、无确认请求、出现「重新查看」；点击后提示框恢复。

## 6. 真实模型接入

详见 `real-model-evaluation.md`。

- 身份：`deepseek-v4.1-flash-1214`（`maas-api`，`openai-completions`，`/v1/models` 200，列表中包含该模型）。
- R0：流式教学 `done`、非空、9.2s；结构化出题 200 首次解析通过。
- R1：真实教学、出题、评分完成；评分给了合理的 rubric 判定，但因为验收答案与模型实际出的「读代码写输出」题不匹配，被正确评为 partial/incorrect（H 类）。
- R2：targeted teaching turn 产生 `teaching_offer`（`purpose: repair`），accept 200；专项诊断对目标误区答案给出 `misconception_present`（qualification `negative`），对部分理解答案给出 `partial_understanding`（qualification `partial`）；`correct1` 生成一次 502 截断（`stopReason: length`, `maxTokens: 4096`）；续跑两次「正确」答案仍因未写出程序输出而被判 `partial_understanding`。
- R3 未执行（预算/拦截）。

预算：约 38 次真实推理调用（上限 40，未超）。台账见 `assets/call-ledger.jsonl`（21 行；其中 15 行 token 字段为 UNKNOWN，因 side-channel 用量日志在运行中途才补上）。

## 7. U01–U13 场景矩阵

| 编号 | 要求 | 结论 | 依据 |
| --- | --- | --- | --- |
| U01 | 未修复误区进入针对性教学与验证 | **PARTIAL** | R2-01 真实教学 + offer 产生已证；后续验证题 `correct1` 截断，完整闭环未走通 |
| U02 | 使用提示答对不误导为独立修复 | PASS（单测/折叠层） | `misconception-fold.test.ts`、`misconception-evidence.test.ts` guided 分支 |
| U03 | 一次独立正确进入 repairing | PASS（折叠层） | 同上 |
| U04 | 第二道不同题后出现确认建议 | PASS（折叠层/HTTP） | `misconception-fold.test.ts`、`server.e52-b3p4-user-loop.test.ts` |
| U05 | 暂不确认：状态不变、不开编辑器、无错误写入 | **PASS** | 组件测试 F03 + 真实浏览器点击验证 |
| U06 | 确认修复进入 resolved 且人工戳正确 | **PASS** | HTTP 测试 + 真实浏览器点击（badge 变为「已确认修复」、出现「复核这条误区」） |
| U07 | 主动复核已关闭误区 | PASS（HTTP 测试，真实模型未执行） | `server.e52-b3p4-user-loop.test.ts` |
| U08 | 复核完成并记录正式证据 | PASS（HTTP 测试，真实模型未执行） | 同上 |
| U09 | reactivate 策略下重新激活 | PASS（折叠层测试，真实模型未执行） | `misconception-fold.test.ts` |
| U10 | 普通错误不错误重新激活 | PASS（折叠层测试） | 同上 |
| U11 | 旧确认建议不能覆盖新证据 | **PASS** | F01-01/03/04/07/11 用例 |
| U12 | 跨课程、跨会话安全 | PASS（HTTP 测试） | `server.e52-b3p4-user-loop.test.ts` |
| U13 | 默认 off 策略文案与实际一致 | PASS（组件测试） | `MisconceptionCard.test.tsx` P07 |

## 8. 工程验证

| 项 | 结果 |
| --- | --- |
| `npm run build` | 通过（`BUILD_EXIT=0`） |
| `npx vitest run` | **271 文件通过；3366 通过、3 跳过、0 失败** |
| `git diff --check` | 无输出 |

## 9. 已知限制

- **验收数据设计**：模型实际出的题多为「读代码写输出」；验收用的通用解释式答案必然被判 partial（H 类），不是模型缺陷。要打开正向闭环，需要按每道真实题面**独立推导**答案（R1 的 `answer-r1.txt` 已是这样做的，但其评分步骤被 auto 模式拦截）。
- **auto 模式拦截**：`live.mjs r1b`（真实评分）与一次只读检查被安全分类器拦下，未重试。
- **预算上限**：约 38/40 次调用已用，不再追加真实调用。
- **真实模型下的正向闭环**（独立正确 → repairing → 两次不同题 → `proposed_resolved` → 确认）未验证。
- **R3 复核 / reactivate** 未用真实模型验证，只有确定性 HTTP 测试。
- **side-channel 计量**：`pi-runner.ts` 新增 `side_channel_usage` 日志（只记计数与 stopReason）；R0/R1 的早期调用无 token 数值（UNKNOWN，未填 0）。
- **R2 夹具**：`live.mjs` 中 `courseKey` 与 `conceptKey` 不一致曾导致 3 次无 offer，已修；属验收夹具问题（H 类）。
- 真实模型单次出题曾截断（`maxTokens 4096`，`stopReason length`），未改生产参数；记为 M07 类观察。

## 10. 是否允许进入 E5.3

**不建议直接进入**。解决以下最小剩余项后可再判定：

1. 用「按题面独立推导的答案」跑通 R2-06/R2-08（两次独立正确 → `proposed_resolved`）与 R2-09（确认 → resolved）。
2. 用真实模型跑 R3 复核（resolved 记录 → review-target → 复核题 → 评分）。
3. 补齐 R1-03/R1-04 在真实模型下的正确/错误答案评分样例。
4. 复核 R2 `correct1` 的截断（`maxTokens 4096` 对长输出题偏紧）是否需要在生产侧处理。

工程侧（F01–F03、6741b9b）**已可放行**；真实模型侧为 PARTIAL，不构成 FAIL/BLOCKED。
