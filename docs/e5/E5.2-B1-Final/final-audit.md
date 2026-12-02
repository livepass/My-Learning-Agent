# E5.2-B1-Final 最终审计 — 教学目标连续性

## 1. 任务与边界

本轮是 B1 的**有限收尾**，只处理 F01–F04（历史来源正式资格、教学完成与权威邀请、异步生成后复查、目标进入生成器）。不重新开展 B0，不实现 B2/B3，不修改掌握度/稳定性/证据权重/推荐与调度等冻结范围。

分支：`feat/e52-b1-trusted-misconception-target`，父提交 `465637e97af5aa1187d8290f91d8d17f28158f08`（tree `e462f598…`）。远程 `main` 仍为封存基准 `6ee663d1…`，未修改、未合并、未建 PR。详见 `assets/baseline/git-baseline.txt`。

独立验收给出的 `E52_B1_TARGET_CONTINUITY_INCOMPLETE / NOT_READY_FOR_MERGE` 状态由本轮收尾解除。

## 2. F01–F04 实现摘要

| 编号 | 核心改动 | 专题报告 |
|---|---|---|
| F01 | `MisconceptionProvenance.authoritative_proof` + `require_trusted` 唯一门禁；历史首条引用只保留兼容分类，不能获得正式资格；禁止任何推断式回填 | `historical-source-validation.md` |
| F02 | 教学 claim → 完成事实 → `teaching_offer` 的服务端状态机；客户端只回显 `teaching_offer_id`；GET/POST `repair-target` 重写；修复导航 handle 交接 | `teaching-offer-authority.md` |
| F03 | 生成后复查实时课程、当前 offer、目标资格；`commitQuestion(expectedRepairOfferId)` 在同一记录锁内检查；重放/冲突契约保持 | `generation-commit-consistency.md` |
| F04 | `buildingQuestionPrompt` 的 `## 本次针对性验证` 条件块；服务端目标进入真实 Provider 输入；知识点标签改用服务端 L1 名称 | `generator-target-validation.md` |

## 3. 教学目标连续性追踪表

以下每一行都给出可核查的生产代码位置或原始日志；「M1 身份是否一致」为真实 HTTP / 浏览器实验结果。

| 环节 | 权威数据来源 | 实际保存位置 | M1 身份是否一致 |
|---|---|---|---|
| 教学候选确认 | `resolveLearningAction()` 委托 B0 `resolveTrustedMisconceptionTarget(require_trusted)`，要求 `authoritative_proof`；账本由 `buildChatLearningActionContext()` 的 `loadEvents()` 提供 | `server/learning-action-channel.ts`、`learning/action-context.ts`、`memory/learner/misconception-identity.ts`；服务端 `MisconceptionRepairTarget` 快照 | **一致**：V01/V09 中 `offer.misconception_id === m1`；历史来源行被拒绝（E03） |
| 教学执行 | `/api/chat/stream` 的 `learning_action.misconception_id` + `state.turnId` | `server/routes/chat.ts` → `learning/record-store.ts` 的 `pending_teaching_target`（claim 无完成时间） | **一致**：`assets/after-fix/repro.txt` 的 `R02-record-after-teach` 显示 `teaching_session_id` 等于会话 ID |
| 教学完成 | E5.1-R2 `confirmTurnPersistence()` 的 `outcome.type === "completed" && persistence.persisted` | `chat.ts` 的 `completeTeachingTarget()` → `teaching_offer.teaching_completed_at` | **一致**：V01 有邀请；V02/V03 未教学或失败时无邀请、无残留 claim |
| VerificationOffer | `teachingOfferId(sessionId, executionId, target)`，execution ID 参与摘要 | `learning/repair-target.ts`、`LearningSessionRecord.teaching_offer` | **一致**：V01 `GET` 返回 M1 邀请；V09 两次教学得到两个不同邀请，各自目标正确 |
| 练习请求 | 客户端仅回显 `teaching_offer_id`；服务端从持久化 `teaching_offer` 读取目标、知识点、课程 | `web/.../LearnPage.tsx`、`web/.../shell/navigation.ts`、`server/routes/sessions.ts` POST | **一致**：V04/V05/V06/V08 对替换 ID、知识点、课程、跨会话邀请一律 409 |
| Provider 输入 | gate 的 `repairTarget.description` 与服务端 `verification_goal` | `learning/question-generator.ts` 的 `## 本次针对性验证` 块；`assets/provider-input/provider-capture.txt` | **一致**：G1 含 D1、G2 含 D2、G0 无条件，M1/M2 输入不同（Q01–Q04/Q08） |
| 提交前复查 | 实时会话记录 + `resolveCourseContext()` + 重新 `loadProfile()/loadEvents()` | `server/routes/sessions.ts` `revalidateRepairTarget` 回调 | **一致**：C04 切换 offer、C05 课程归档均 409 且题目数 0 |
| 题目冻结 | `commitQuestion(expectedRepairOfferId)` 在 `runExclusive` 同一写入边界内检查 | `learning/record-store.ts`、`LearningSessionRecord.questions[].repair_target` | **一致**：E01 `frozen === m1`，描述等于 D1；Q06 模型输出不能替换 |
| 正式作答 | 已冻结题目的 `question_id` / `question_version` | `server/routes/sessions.ts` `/learning/attempts` → `attempts[]` | **一致**：E01 `attempts[0].question_id` 等于题目 ID，且未新增 B3 关联证据 |

## 4. 最终门禁 G01–G25

| 门禁 | 结论 | 主要证据 |
|---|---|---|
| G01 Git 基准及冻结边界 | PASS | `assets/baseline/git-baseline.txt` |
| G02 修复前问题复现或排除 | PASS | `assets/before-fix/repro.txt`（R01–R05 全部复现） |
| G03 历史首条引用不能冒充权威创建证明 | PASS | `historical-source-validation.md`、P03/P09 |
| G04 合法新创建误区仍可成为正式目标 | PASS | P01、V01、E01 |
| G05 历史普通读取及人工管理兼容 | PASS | P07/P08/E03 |
| G06 正式邀请绑定真实教学完成事实 | PASS | `teaching-offer-authority.md`、V01 |
| G07 未完成或失败教学不产生虚假正式邀请 | PASS | V02/V03、浏览器 S1b |
| G08 同知识点 M1/M2 不可错误替换 | PASS | V04/V09、E02 |
| G09 教学会话到练习会话的权威交接 | PASS | handle 修复 + 浏览器 S2、`navigation.test.ts` |
| G10 跨课程及跨知识点目标保护 | PASS | V05/V06/E03、`server.e52-b1-verification.test.ts` E03 |
| G11 实时课程与会话写入资格复查 | PASS | C05、`assets/concurrency/concurrency-barriers.txt` |
| G12 生成期间当前 offer 切换保护 | PASS | C04、R03 修复后 |
| G13 同一记录锁内 offer 与题目提交一致性 | PASS | `commitQuestion(expectedRepairOfferId)` + C04/C12 |
| G14 合法历史题目及请求重放兼容 | PASS | C07/C08/C09、Q09/Q10 |
| G15 实际生成器收到具体误区条件 | PASS | `generator-target-validation.md` |
| G16 M1/M2 Provider 输入具有明确目标差异 | PASS | `assets/provider-input/provider-capture.txt` |
| G17 模型不能替换服务端冻结目标 | PASS | Q06/Q07 |
| G18 真实教学至正式作答完整链路 | PASS | E01、`assets/http-tests/specialized-http.txt` |
| G19 浏览器实际教学至练习路径 | PASS | `assets/browser/browser-summary.json`（8/8） |
| G20 普通学习及历史题目无回归 | PASS | E05、定向 43 文件 / 851 用例、全量 244 文件 |
| G21 未提前实现 B2/B3 | PASS | `end-to-end-validation.md` 第 8 节 |
| G22 全量回归零失败 | PASS | `assets/full-suite/full-suite.txt`（exit 0） |
| G23 前后端 TypeScript 检查 | PASS | `assets/typecheck/*.txt`（exit 0） |
| G24 完整生产构建 | PASS | `assets/build/build.txt`（exit 0） |
| G25 原始证据及已知限制登记 | PASS | 本报告第 5 节 + `assets/` 全部原始日志 |

核心收尾门禁 G03、G06–G13、G15–G18 全部有真实 HTTP / 确定性屏障 / 真实 Provider 捕获 / 浏览器点击的断言证据，不是仅凭既有测试通过推断。

## 5. 已知限制（延续 B1 并补充本轮）

```text
A20-F5
跨存储原子性限制（跨学习者存储 / 课程存储的竞态窗口）
历史数据污染统计未执行
多进程压力测试未执行
真实模型教学有效性未验证
```

本轮补充：

- 历史数据不自动迁移；缺少 `origin_event_id` 的记录保守降级，不获得正式误区验证资格，也不会被重建回填。
- 服务端正式 attempt 证据为 B3 预留契约，当前生产无写入路径，本轮未验证该分支的端到端效果。
- 教学与练习共用同一会话；跨会话邀请转移未开放，其他会话的邀请一律拒绝。验证邀请卡片是瞬时 UI 状态，刷新后事实仍可经 `GET` 读取，但不会凭 URL 虚构。
- 非 stream `/api/chat` 路径沿用运行时回复成功后持久化语义；正式邀请的权威完成判定以 stream 路径的 `confirmTurnPersistence` 为准。
- 浏览器与专项测试使用确定性 Mock Provider，结论为 `ENGINEERING_FUNCTIONAL_VALIDATION`，不代表真实模型教学有效性。
- C06：产品不提供会话跨课程重绑，使用真实可达的课程归档/写入资格变化验证，未新增危险接口。

## 6. 最终状态

```text
READY_FOR_E52_B1_FINAL_REVIEW
```
