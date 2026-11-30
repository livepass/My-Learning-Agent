# E5.1-R2 真实浏览器验证

验证日期：2026-11-30
脚本：`docs/e5/E5.1-R2/assets/browser/run.mjs`（使用说明见同目录 `README.md`）
运行日志：`docs/e5/E5.1-R2/assets/browser/browser-run.txt`
汇总：`docs/e5/E5.1-R2/assets/browser/browser-summary.json`

---

## 1. 环境

| 项目 | 实际值 |
|---|---|
| 浏览器 | **Google Chrome for Testing 159.0.8154.6**（`chromium-1255/chrome-win64/chrome.exe`），headless |
| 驱动 | `playwright-core@^1.65.1`（临时目录，不提交依赖） |
| 服务端 | 真实 `apps/learning-agent/src/server.ts`（`--import tsx`），端口 18961 |
| 前端 | 真实 `npm run build` 产物 |
| Provider | 本地确定性模拟 Provider，端口 18962，OpenAI-compatible / SSE |
| 视口 | 1440×900、390×844、320×640 |
| Provider 调用 | **27 次**（`browser-summary.json.provider_calls`） |
| 双课程 | 英语同义替换 `course_4c6f7886`、高等数学 `course_2247a906` |

## 2. 隔离与数据

- `mkdtemp` 独立 HOME；`--home / --config-dir / --data-dir / --workspace / --skills-dir` 全部指向临时目录；
- 独立 Provider 配置，不读取用户 `runtime/config/config.json`；
- `seed()` 只写临时 `learner/profile.json` 准备初始状态；所有被验收流程通过真实点击、真实 API、真实评分与证据写入完成；
- 运行结束删除临时 HOME；
- 脚本与 README 不含密钥或私人数据。

## 3. 确定性控制（不改变生产逻辑）

| 场景 | 控制 |
|---|---|
| BR206 / BR207 | 教学请求在 Provider 内 `await` 暂停；脚本等待 `teachingPaused` 后切会话/离开页面，再 release |
| BR208 | `failTeaching` 使教学请求返回 500 |
| B22 | `failQuestions` 使出题请求返回 500，关闭后重试 |
| B23 | `page.route("**/learning/attempts/*/finalize")` 返回 500，解除后重试 |
| B15 | 真实 `dblclick()`，以 Provider 调用数增量断言只出题一次 |

## 4. BR201–BR212 结果

| 编号 | 场景 | 结果 | 证据 |
|---|---|---|---|
| BR201 | 课程 A 会话打开课程 B 正式复习 | PASS：提示「当前会话属于另一门课程」 | `BR201-review-mismatch.png` |
| BR202 | **实际点击**「在《高等数学》新建练习会话」 | PASS：创建并打开课程 B 会话，「生成复习题」变为可用 | `BR202-review-session-created.png` |
| BR203 | 生成正式复习题 | PASS：题目在课程 B 会话中生成 | `BR203-review-question.png` |
| BR204 | 作答、评分、记录正式证据 | PASS：记录完成 | `BR204-review-recorded.png` |
| BR205 | AI 针对性教学成功 | PASS：展示「进行验证练习」 | `BR205-offer.png` |
| BR206 | 教学过程中切换会话 | PASS：停留在新会话，旧回复未抢占（`session=… offer=0`） | `BR206-switched.png` |
| BR207 | 教学过程中离开页面 | PASS：仍在今日页（`page=today`） | `BR207-left-page.png` |
| BR208 | 教学模型失败 | PASS：无验证入口（`offer=0`） | `BR208-failed.png` |
| BR209 | 失败后重新尝试成功 | PASS：恢复合法验证入口 | `BR209-retry.png` |
| BR210 | 教学取消/停止 | **未单独执行**（见 §6） | — |
| BR211 | 教学失败后刷新 | PASS：刷新不重建验证入口（`offer after reload=0`） | `BR211-reload-no-offer.png` |
| BR212 | 验证练习、评分、正式证据、建议刷新 | PASS：完整闭环记录完成 | `BR212-confirm/question/recorded.png` |

BR202 严禁用直接 API 创建目标会话替代点击：脚本先通过 UI 进入复习页，点击按钮，再等待「生成复习题」可用；`startLearning` 由按钮触发。脚本中出现的两处 `POST /learning/start` 只用于准备「课程 A 当前会话」与「BR206 的另一个会话」，不是 BR202 的目标会话。

## 5. R1 遗留场景补充

| 编号 | 内容 | 结果 | 证据 |
|---|---|---|---|
| B09 | 诊断推荐实际生成题目（R1 只到确认页） | PASS | `B09-diagnose-question.png` |
| B10 | 迁移推荐实际生成题目 | PASS | `B10-transfer-question.png` |
| B14 | 取消推荐行动 | PASS：Provider 调用增量 0 | `B14-cancelled.png` |
| B15 | 快速双击生成 | PASS：Provider 调用增量 1 | `B15-double-click.png` |
| B18 | 前进、后退、刷新 | PASS：可前进/后退；刷新不恢复验证入口 | `B18-back/forward/refresh.png` |
| B19 | 390×844 | PASS：横向溢出 0 | `B19-mobile-390.png` |
| B20 | 320×640 | PASS：横向溢出 0 | `B20-mobile-320.png` |
| B22 | 模型失败后的成功恢复 | PASS：失败后重新生成成功 | `B22-model-failure/recovered.png` |
| B23 | 正式证据提交失败后的提示与恢复 | PASS：注入 500 后重试成功 | `B23-evidence-failure/recovered.png` |
| B24 | 学习档案与课程页 | PASS | `B24-profile/course.png` |

## 6. 未执行 / 未单独执行

| 项目 | 原因 | 替代证据 |
|---|---|---|
| BR210 教学取消/停止 | 浏览器脚本未单独点击停止按钮；停止的终态已在 `chat-store.test.ts` 与 `LearnPage.action-intent.test.tsx` 的 `aborted` 用例覆盖 | 组件/Store 测试；不冒充浏览器通过 |
| B16 会话切换时的迟到练习响应 | 未单独构造练习场景；教学场景 BR206 已用真实暂停证明旧回复不抢占 | `PracticePage.action-execution.test.tsx`（deferred promise） |
| B17 未完成练习保护 | 未单独在浏览器构造 | `PracticePage.action-intent.test.tsx`「never overwrites an unfinished question」 |
| B21 中英文切换 | 本次脚本的语言下拉未命中（设置页结构变化），未留截图 | 现有 i18n 回归测试；R1 `B21-language-en.png` |
| B13 推荐失效（R1 已执行） | R2 未重复执行 | R1 `B18-stale-rejected.png` + R2 组件 `R2-202/R2-207` |
| B23 第二类失败（服务端已写入但客户端未收到） | 未构造；只覆盖「服务端未完成写入」 | 未验证幂等恢复的第二类场景，登记为限制 |

`failure.png` 是首次运行在 BR202 暴露「会话创建令牌自失效」时的诊断截图，保留作为问题发现记录；该问题已修复并在最终运行中通过。

## 7. 证据要求对照

| 要求 | 证据 |
|---|---|
| 页面截图 | 29 张场景截图（+1 张历史 failure） |
| 实际操作日志 | `browser-run.txt`（逐场景 PASS/FAIL、SHOT、PAGE_ERROR） |
| API 请求/响应摘要 | 日志中的 409/502/500 注入与恢复记录；`browser-summary.json` |
| 模型调用次数 | `provider_calls=27`；B14 delta 0、B15 delta 1 |
| 课程 ID | `course_4c6f7886`（英语）、`course_2247a906`（数学） |
| 知识点 ID | `concept_learn`、`concept_review`、`concept_diagnose`、`concept_transfer` 等（脚本 seed） |
| 会话 ID | BR206 记录迟到返回时的目标会话 `2026-11-30T12-30-57-242Z_01a22c6f-…jsonl` |
| 题目 ID / 证据 ID | 由服务端生成并写入临时数据目录；运行结束随临时 HOME 清理，未保留原始 ID 快照（限制） |
| 操作前后状态 | `seed()` 初始状态 + 页面断言；未保留完整 profile 快照（限制） |

并发场景（BR206）保留了三段顺序证据：请求开始（`waitTeachingPaused`）→ 用户切换（`page.goto`）→ 旧请求返回（`releaseTeaching` 后 1.5s）→ 最终断言 `session` 仍为新会话且 `offer=0`，不是只留一张最终截图。

## 8. 结论边界

- 真实 Chromium 核心 P0 闭环已完成：BR201–BR209、BR211、BR212 全部 PASS；
- 未执行项按 §6 如实登记，未标记为浏览器 PASS；
- 真实模型仍未使用；本轮所有「教学」均为模拟 Provider 文本，不能评价真实教学质量。
