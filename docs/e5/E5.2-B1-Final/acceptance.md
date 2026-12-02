# E5.2-B1-Final 验收记录

所有日志为原始输出（`.txt`，未被 `.gitignore` 忽略）。命令均在项目根目录执行。

## 第一层：修复前后对照

复现脚本 `apps/learning-agent/src/e52-b1f-repro.test.ts` 在父提交 `465637e` 与修复后各跑一次；观察型，不断言契约，只打印当前生产代码行为。修复前：`assets/before-fix/repro.txt`；修复后：`assets/after-fix/repro.txt`。

| 风险 | baseline_result | fixed_result | expected_result | actual_result | status |
|---|---|---|---|---|---|
| R01 历史首条引用获得正式资格 | G2 `trusted / repair ok`，HTTP 200 建立正式 offer | `trust trusted` 但 `authoritative false`，正式入口 `provenance_unknown`，HTTP 409 `teaching_offer_missing` | 无创建证明不得获得正式资格 | 与预期一致 | PASS |
| R02 教学后目标被替换 / 无教学建邀请 | M1 教学后改 M2 成功并冻结 M2；未教学也能 200 建邀请 | 409 `teaching_offer_target_mismatch` / `teaching_offer_mismatch` / `teaching_offer_missing` | 邀请绑定真实教学完成事实 | 与预期一致 | PASS |
| R03 生成期间切换当前 offer | 旧 M1 请求 200，`questions: 1`，冻结 M1 | 409 `repair_target_changed`，`questions: 0`，`frozen: null` | 旧请求不提交 | 与预期一致 | PASS |
| R04 生成期间课程上下文变化 | 归档后仍 200 提交 | 409 `course_mismatch`，`questions: 0` | 写入资格变化后不提交 | 与预期一致 | PASS |
| R05 目标没有进入模型输入 | 普通/M1/M2 三组 Provider 输入完全相同，均不含误区描述 | G0 无条件；M1 含 D1、M2 含 D2；M1≠M2≠G0 | 具体目标实际进入生成器 | 与预期一致 | PASS |

五项风险全部复现并全部修复，无 `NOT_REPRODUCED_WITH_EVIDENCE` 项。C06 说明：产品不提供会话跨课程重绑，使用真实可达的课程归档验证，登记为限制而非新增接口。

## 第二层：专项验证

| 组 | 覆盖 | 载体 |
|---|---|---|
| P01–P10 | 历史来源正式资格 | `apps/learning-agent/src/memory/learner/misconception-formal-source.test.ts`（9 例）+ 真实 HTTP（P10） |
| V01–V14 | 教学邀请权威绑定 | `apps/learning-agent/src/e52-b1f-specialized.test.ts`（V 组 3 例）+ `server.e52-b1-verification.test.ts` |
| C01–C12 | 异步生成与提交一致性 | 专项 C 组（2 例确定性屏障）+ `server.e52-b1-verification.test.ts`、`server.learning-generate.test.ts` |
| Q01–Q10 | 生成器目标条件 | 专项 Q 组（2 例，真实 Provider 捕获）+ `question-generator.test.ts` |
| E01–E06 | 端到端 | 专项 E01/E03 + 浏览器 + `end-to-end-validation.md` |

`apps/learning-agent/src/e52-b1f-specialized.test.ts`：**9 例全部通过**（V 3 / Q 2 / E 2 / C 2），原始输出 `assets/targeted-tests/specialized.txt`。B0 旧测试 `misconception-trusted-target.test.ts`（29 例）按契约变更更新，未删除断言。

## 第三层：定向回归

```
命令：npx vitest run <43 个 B0/B1/E5.1/课程/前端相关文件>
结果：43 文件 / 851 用例 / 851 通过 / 0 失败 / 0 跳过
退出码：0
日志：assets/targeted-tests/targeted-regression.txt
补充：assets/targeted-tests/f01-formal-source.txt、learn-page-f02.txt、navigation-handoff.txt
```

覆盖 B0 误区身份与权威解析、B1 来源保护、真实 Agent 教学执行、教学成功与持久化、E5.1 验证邀请、正式出题请求、Provider 输入、会话并发保护、题目冻结与幂等、正式作答、课程隔离、correction/画像重建、普通知识点学习、前端页面交互。

首次定向回归暴露 `LearnPage.action-intent.test.tsx` 两例因 F02 契约变更失败，已按服务端邀请 mock 重写并新增「无邀请不显示卡片」「只回显 handle」断言，重跑全绿。

## 第四层：浏览器

```
命令：PLAYWRIGHT_MODULE=.tmp/pw/node_modules/playwright-core node docs/e5/E5.2-B1-Final/assets/browser/run.mjs
结果：8 场景 / 0 失败 / pageerror 0
退出码：0
Provider：deterministic fixture — ENGINEERING_FUNCTIONAL_VALIDATION
日志：assets/browser/browser-run.txt、browser-summary.json；截图 8 张
```

浏览器验收发现并促成两处生产修复（导航 handle 交接参数缺失、正式验证题知识点标签应来自服务端 L1），修复后 8/8 通过。

## 第五层：全量回归

```
命令：npx vitest run
测试文件数量：244
测试用例数量：3023（3020 通过 + 3 跳过）
通过数量：3020
失败数量：0
跳过数量：3（与 B1 基线一致，无新增未解释跳过）
退出码：0
日志：assets/full-suite/full-suite.txt
```

本次一次通过，未命中 B0 期间记录的 Windows 高并发抖动；既有失败日志仍完整保留在 B0/B1 目录。

## 第六层：工程检查

| 检查 | 命令 | 退出码 | 日志 |
|---|---|---|---|
| 后端 TypeScript | `npx tsc -p apps/learning-agent/tsconfig.json --noEmit` | 0 | `assets/typecheck/backend.txt` |
| 前端 TypeScript | `npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit` | 0 | `assets/typecheck/frontend.txt` |
| 完整生产构建 | `npm run build` | 0 | `assets/build/build.txt` |
| Git diff 检查 | `git diff --check` / `git diff --stat` | 0（仅 CRLF 提示） | `assets/baseline/diff-check.txt` |

## 证据索引

```
assets/baseline/git-baseline.txt          基准核对
assets/baseline/diff-check.txt            diff 检查与改动清单
assets/before-fix/repro.txt              修复前 R01–R05
assets/after-fix/repro.txt               修复后 R01–R05
assets/http-tests/specialized-http.txt   真实 HTTP 断言汇总
assets/provider-input/provider-capture.txt   Provider 输入捕获（G0/M1/M2 + Q05/Q06/Q07）
assets/concurrency/concurrency-barriers.txt 确定性并发屏障 C04/C05
assets/browser/                          脚本、日志、结构化结果与 8 张截图
assets/targeted-tests/                   定向回归与专项日志
assets/full-suite/full-suite.txt         全量回归
assets/typecheck/  assets/build/        工程检查
```

## 生产代码变更范围

20 个已跟踪源文件修改、3 个新增测试文件、1 个新增文档目录。核心位置：

```text
src/memory/learner/misconception-identity.ts       F01 权威证明门禁
src/memory/learner/types.ts                        教学 claim/offer 与会话记录字段
src/learning/repair-target.ts                       teachingOfferId / withTeachingOffer
src/learning/record-store.ts                       教学状态机 + commitQuestion 锁内 offer 校验
src/learning/question-generator.ts                 F04 生成器条件块
src/learning/question-service.ts                  目标上下文传递 + expectedRepairOfferId
src/server/learning-action-channel.ts              教学候选需账本 + target 回传
src/server/routes/chat.ts                          教学开始/完成/中止绑定
src/server/routes/sessions.ts                      GET/POST 邀请、出题 gate、生成后复查
src/server.ts                                      注入 learningRecordStore
web/src/api/learning.ts                            GET/accept 邀请 API
web/src/react/pages/LearnPage.tsx                  只回显服务端邀请
web/src/react/pages/PracticePage.tsx               用 handle 换目标
web/src/utils/action-intent.ts                     ACTION_OFFER_PARAM
web/src/react/shell/navigation.ts                  handle 写入/清除修复
```

冻结范围内未改动：掌握度/稳定性/可提取性算法、证据权重与阈值、active→repairing 推进、自动 resolved、推荐优先级、复习资格、长期计划、调度、AppShell、Provider 配置、真实用户数据。

## 最终状态

```text
READY_FOR_E52_B1_FINAL_REVIEW
```

最新 Commit 与 Git Tree 在推送后的最终提交报告中给出（本文档与代码同批提交，不预先填写未产生的值）。门禁 G01–G25 全表见 `final-audit.md`。
