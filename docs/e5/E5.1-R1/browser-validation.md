# E5.1-R1 真实浏览器验证

验证日期：2026-11-29
运行脚本：`/tmp/e51-browser/run.mjs`（playwright-core 驱动，运行后临时 HOME 已按脚本清理）
证据目录：`docs/e5/E5.1-R1/assets/browser/`

---

## 1. 实际环境

| 项目 | 实际值 |
|---|---|
| 浏览器 | **Google Chrome for Testing 159.0.8154.6**（`%LOCALAPPDATA%/ms-playwright/chromium-1255/chrome-win64/chrome.exe`），headless |
| 驱动 | `playwright-core@^1.65.1`（`/tmp/e51-browser`，独立于仓库依赖） |
| 服务端 | 真实 `apps/learning-agent/src/server.ts`，经 `--import tsx` 启动，监听 `127.0.0.1:18951` |
| 前端 | 真实构建产物由该服务端提供（与 `npm run build` 同一套代码） |
| 模型 Provider | 本地确定性模拟 Provider（Node `http` 服务，`127.0.0.1:18952`），OpenAI-compatible `/v1/chat/completions`，支持 SSE 流式与非流式 |
| Provider 识别逻辑 | 请求体含 `judgment` → 评分（`partial` 判定）；含 `reference_answer` → 出题（按提示词区分 `application` / `transfer` / `free_recall`）；否则 → 针对性教学文本 |
| 模型调用次数 | `provider_calls = 7`（`assets/browser/browser-summary.json`、`assets/browser/browser-run.txt`） |
| 视口 | 1440×900（桌面全闭环）、390×844、320×640 |

## 2. 测试数据隔离

- `mkdtemp()` 创建独立 HOME，服务端以 `--home / --config-dir / --data-dir / --workspace / --skills-dir` 全部指向该临时目录；
- 独立 `config/config.json` 只定义 `fixture` provider，**未读取、未修改用户 `runtime/config/config.json`、模型配置或 API 密钥**；
- 双课程 fixture：通过真实 `POST /api/courses` 创建「英语同义替换」与「高等数学」；
- `seed()` 只用于准备初始学习状态（写临时目录内的 `learner/profile.json`），符合任务 §9.5「允许使用测试夹具准备初始学习状态」；被验收的所有流程均通过真实页面点击、真实 API、真实评分与证据写入完成；
- 独立端口 18951 / 18952；不读取或修改用户真实学习数据；
- 运行结束后按脚本清理临时 HOME（`KEEP_HOME` 未开启），因此未保留完整临时存储目录；保留的是截图、运行日志与 `browser-summary.json` 中登记的证据 ID。

## 3. 编号映射说明

脚本内部截图编号与任务书 §9.4 的 B01–B24 **不是一一对应**：脚本按操作顺序编号，任务书按场景语义编号。下表给出严格映射，避免把截图文件名误读为任务场景编号。

| 任务编号 | 场景 | 实际执行内容 | 截图 / 日志 | 结果 |
|---|---|---|---|---|
| B01 | 今日学习点击误区纠正推荐 | 今日页显示 `misconception` 推荐，点击进入行动确认 | `B01-today-learn.png` | 通过 |
| B02 | 确认课程、知识点及推荐原因 | 确认页展示课程、知识点、`active_misconception` 原因与误区 | `B02-learn-confirm.png` | 通过 |
| B03 | 点击开始针对性教学 | 创建课程会话并发送针对性教学轮 | `B03-learn-chat.png` | 通过 |
| B04 | 教学完成后进入验证练习 | 教学轮启动后出现「进行验证练习」提示条 | `B04-verification-offer.png` | 通过 |
| B05 | 验证练习确认页保留原目标 | 跳转练习确认页，保留原课程/知识点/误区 | `B05-verification-confirm.png` | 通过 |
| B06 | 作答、评分、记录正式证据 | 提交作答 → 开始评分 → 记录本次学习结果（`partial` 判定） | `B06-verification-question.png`、`B07-verification-scored.png`、`B08-verification-recorded.png` | 通过 |
| B07 | 返回今日学习并检查建议刷新 | 证据写入后回到今日页，建议重新计算 | `B09-today-after.png` | 通过 |
| B08 | 巩固推荐并生成应用练习 | 今日页 → 确认页 → 生成 `fixture question`（application） | `B10-today-practice.png`、`B11-practice-confirm.png`、`B12-practice-question.png` | 通过（真实出题） |
| B09 | 诊断推荐并生成诊断练习 | 浏览器执行到确认页，验证「补充诊断」文案与目标保留；**未在该浏览器会话中点击生成题目** | `B13-diagnose-confirm.png` | 部分执行；出题由 `PracticePage.action-intent.test.tsx` 的 diagnose 用例覆盖 |
| B10 | 迁移推荐并生成迁移练习 | 浏览器执行到确认页，验证「迁移检验」文案与目标保留；**未在该浏览器会话中点击生成题目** | `B14-transfer-confirm.png` | 部分执行；出题与题型保持由 jsdom 用例覆盖 |
| B11 | 课程 A 会话点击课程 B 复习 | 在英语会话中打开数学课程复习，页面拒绝并提示「当前会话属于另一门课程」 | `B15-review-course-mismatch.png` | 通过 |
| B12 | 进入正确课程 B 会话并完成复习 | 通过真实 API 创建数学课程会话，生成复习题、作答、评分、记录正式证据 | `B16-review-ready.png`、`B16-review-question.png`、`B17-review-recorded.png` | 通过 |
| B13 | 推荐在确认前失效 | 在确认页停留期间用 fixture 改变知识状态，点击「开始针对性学习」后展示「这条建议已经更新」并拒绝执行 | `B18-stale-rejected.png` | 通过 |
| B14 | 确认页面取消行动 | **未单独执行浏览器场景** | — | 由 `PracticePage.action-intent.test.tsx`「cancelling the action only leaves the page: no question, no model call」覆盖 |
| B15 | 快速双击执行按钮 | **未单独执行浏览器场景** | — | 由 `PracticePage.action-intent.test.tsx`「a double click pays for one generation, not two」覆盖 |
| B16 | 用户切换会话时旧请求返回 | **未单独执行浏览器场景** | — | 由 `PracticePage.action-execution.test.tsx` 的 deferred promise 用例覆盖 |
| B17 | 已存在未完成练习时点击推荐 | **未单独执行浏览器场景** | — | 由 `PracticePage.action-intent.test.tsx`「never overwrites an unfinished question in the open conversation」覆盖 |
| B18 | 页面刷新及浏览器前进后退 | 刷新后验证入口被安全恢复（`verificationFromLocation()`）；**前进/后退未单独执行** | `B04b-refresh-restore.png` | 部分执行 |
| B19 | 390px 确认面板完整可操作 | 390×844 视口，检查面板、按钮与滚动，横向溢出 0px | `B19-mobile-390.png` | 通过 |
| B20 | 320px 确认面板完整可操作 | 320×640 视口，检查面板、按钮与滚动，横向溢出 0px | `B20-mobile-320.png` | 通过 |
| B21 | 中英文切换 | 切换到英文后行动确认面板文案同步 | `B21-language-en.png` | 通过 |
| B22 | 模型调用失败后的恢复 | 关闭模拟 Provider 后点击生成练习，页面给出失败反馈而非伪造成功 | `B22-model-failure.png`（`browser-run.txt` 记录 `PAGE_ERROR ... 502`） | 通过；截图在 v1 summary 清单中遗漏，R1 收尾时按实际文件补登记，其他采集字段未改 |
| B23 | 正式证据提交失败后的提示 | **未执行** | — | 见 §5 未执行清单 |
| B24 | 学习档案与课程页面关键回归 | 档案页、课程页在 R1 改动后正常渲染 | `B24-profile.png`、`B24-course.png` | 通过 |

## 4. 关键证据引用

| 证据 | 文件 |
|---|---|
| 操作日志（含每次截图、移动端溢出值、Provider 调用数） | `assets/browser/browser-run.txt` |
| 运行汇总（视口、Provider 调用数、跨课程会话 ID、复习证据 ID、截图清单） | `assets/browser/browser-summary.json` |
| 全部截图 | `assets/browser/B*.png`（26 张，含 `B04b` 刷新恢复与 `B22` 模型失败） |
| 跨课程会话 | `course_a_session` / `course_b_session` 两个真实 `.jsonl` 会话文件名，见 `browser-summary.json` |
| 正式复习证据 | `concept_id=concept_review`、`course_id`（数学课程）、`attempt_id=qg_e158a616134649f3b15d4e223b8c27ac`，见 `browser-summary.json.review.evidence` |
| 服务端输出 | `browser-run.txt` 首行 `[inno-server] listening on http://localhost:18951` 与临时 config 路径 |
| 状态前后参照 | `assets/state-before-after/g3-e51-state.json`（E5.1 既有 G3 证据，作为闭环参照，不冒充 R1 浏览器新采集） |
| 模型失败 | `PAGE_ERROR ... 502 (Bad Gateway)`，见 `browser-run.txt` |

`provider_calls = 7` 说明出题/评分/教学链路确实调用了模型边界；B22 中关闭 Provider 后不再产生成功题目，页面展示失败状态。

## 5. 未执行项目（如实登记）

1. **任务 B23「正式证据提交失败后的提示」未执行**：浏览器脚本未实现证据提交失败的注入场景。R1 没有修改证据提交链路，也未新建失败注入路径；本项不作为「浏览器通过」申报。
2. **任务 B14 / B15 / B16 / B17 未单独留浏览器证据**：这些并发与用户操作保护场景由确定性 jsdom 用例（deferred promise、请求计数）覆盖，属于逻辑验收通过，不冒充真实浏览器验收通过。
3. **任务 B18 的前进/后退部分未执行**：只验证了刷新后意图恢复。
4. **任务 B09 / B10 的浏览器出题步骤未执行**：只到确认页；诊断/迁移题目生成由组件测试覆盖。
5. **B22 的恢复路径（失败后再次成功生成）未执行**：只验证了失败反馈。
6. 临时 HOME 已按脚本清理，未保留完整 API 请求/响应原文与完整存储快照；保留的是运行日志、截图与汇总中登记的 ID。

上述缺口均不涉及「核心真实 Chromium 学习闭环」：B01–B08、B11–B13、B19–B21、B24 已在真实浏览器执行。按任务 §9.1，组件测试不被用来替代真实浏览器验收结论；本报告明确区分两者。

## 6. 结论边界

- **真实浏览器核心闭环已完成**：推荐 → 确认 → 针对性教学 → 验证练习 → 作答/评分 → 正式证据 → 建议刷新，以及跨课程复习隔离与移动端可操作性，均有真实 Chromium 截图与操作日志。
- 未执行项按 §5 登记，不改写为「已执行」，不删除任何失败/缺失记录。
- 真实模型 Provider 不可用属于环境限制，与浏览器验收分开登记（见 `learning-validation.md` 与 `assets/model/real-model-check.txt`）。
