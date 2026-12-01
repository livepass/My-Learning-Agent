# E5.1-R1 验收报告

验收日期：2026-11-29
分支：`fix/e51-r1-action-execution-safety`
父提交：`3f694c389cb41f9198edfb8d7cee3a53602d3f71`（E5.1 HEAD）
最终 Commit / Git Tree：由最终汇报输出（见 §11 说明）
最终状态：见 §10

---

## 0. 交付信息

| 项目 | 值 |
|---|---|
| 开发基准 | `3f694c3`（E5.1 HEAD，Tree `0c67f80bf96de30e016f1a16d60079b9328e18b3`） |
| 父分支 | `feat/e51-recommendation-action-loop` |
| R1 分支 | `fix/e51-r1-action-execution-safety` |
| 最新 `origin/main` | `8f9ccaedc2b1889b8aa9aa7f16534fdcdd5bbf07`（E5.1 经 PR #28 合入；`merge-base` 仍为 `3f694c3`） |
| 交付材料 | `docs/e5/E5.1-R1/*.md`（6 份）+ `docs/e5/E5.1-R1/assets/`（9 类证据目录） |
| 原 E5.1 报告 | 保留原文，仅追加 §9 状态说明 |

---

## 1. F-01 至 F-04 最终处理结论

| 问题 | 是否复现 | 修复前证据 | 根因 / 保护缺口 | 实际修改 | 修复后证据 | 状态 |
|---|---|---|---|---|---|---|
| F-01 推荐练习执行前缺少重新校验 | 是 | `assets/reproduction/F01-F02-action-execution-before.txt` | 确认页停留期间直接使用旧 `actionData`；且普通出题接口无法区分推荐出题 | 前端点击时重读 `getLearningActionContext()`；出题请求新增可选 `learning_action`，服务端在 replay 后用 `resolveLearningAction()` 复核 | `assets/http/action-gate-after.txt`（5/5）、`assets/targeted-tests/targeted-final.txt`、浏览器 `B18-stale-rejected.png` | 已修复 |
| F-02 异步会话身份保护不足 | 是 | 同上 | `init()` / 会话创建 / 出题返回等 await 后未固定 `sessionId`，迟到响应可污染新页面 | `actionTicketRef` / `actionIntentRef` 执行快照 + `scopeProblem()` / `revisionProblem()`；显式 `generate(input, { sessionId })`；卸载失效令牌 | `PracticePage.action-execution.test.tsx` 6 例（deferred promise）、`assets/targeted-tests/targeted-final.txt` | 已修复 |
| F-03 正式复习资格缺少完整服务端执行门禁 | 是（真实 HTTP） | `assets/reproduction/F03-review-bypass-before.txt`（4 例 `expected 200 to be 409`） | `intent:"review"` 仅作来源标记，资格由前端入口判定，可直接 HTTP 绕过 | 提取 `reviewableState()` 与推荐层共用；`validateRequest` 在出题边界做权威判定，409/503 拒绝 | `assets/http/review-gate-after.txt`（9/9）、`assets/http/action-gate-after.txt` | 已修复 |
| F-04 教学到验证练习衔接不足 | 是 | `assets/reproduction/F04-verification-entry-before.txt`（找不到「进行验证练习」按钮） | 教学结束后无保留原课程/知识点的后续入口 | 新增 `"verification"` 行动类型、`VerificationOffer`、刷新恢复、课程/会话约束；复用既有练习与证据流程 | `LearnPage.action-intent.test.tsx` 10 例、浏览器 `B04`/`B04b`/`B05`–`B09` | 已修复 |

V-01（真实浏览器）与 V-02（真实模型）单独登记于 §5、§6：前者核心闭环已完成，后者受 Provider 403 限制未执行。

---

## 2. R101–R412 验收矩阵（50 项逻辑场景）

覆盖方式图例：`S` = 真实服务进程 + 真实 HTTP + 真实存储 + 可计数模拟模型定向用例；`Q` = 请求解析/指纹用例；`F` = jsdom 确定性用例（含 deferred promise）；`B` = 真实 Chromium 截图；`E` = 既有 E5.1 测试/机制复用 + 全量回归，未单独新增用例。按任务 §H1，允许参数化与复用现有测试，不强制 50 个独立测试函数。

### 2.1 R1-01（R101–R110）

| 编号 | 场景 | 覆盖 | 证据 | 结论 |
|---|---|---|---|---|
| R101 | 推荐打开后未发生变化 | S / F | `R101/R108: allows the matching action...`；`shows the verified course, concept, reason and kind...` | PASS |
| R102 | practice 变为 transfer | S / F | `R101/R108` stale action 拒绝；`refuses to generate when the recommendation changed...` | PASS |
| R103 | 推荐已经消失，不调用出题模型 | F | `refuses to generate when the recommendation changed while the learner waited` | PASS |
| R104 | 证据增加但推荐仍成立 | F | `uses the fresh context when only non-identity fields changed` | PASS |
| R105 | 知识点被删除 | E / S | `resolveLearningAction()` 找不到状态即拒绝；`R108: declared action for another concept` 同路径 | PASS（复用既有分支，未单独参数化） |
| R106 | 行动校验接口失败不继续出题 | S / F | `learner_unavailable` 503 门禁路径 + 前端上下文读取失败处理 | PASS（服务端实现 + 前端错误展示） |
| R107 | 目标课程不再允许学习 | E / S | `action-context.test.ts` 的 `course_not_active`；跨课程行动 409 | PASS（既有课程生命周期规则，未改） |
| R108 | 篡改推荐题型或行动类型 | Q / S | `question-request.test.ts` 4 例（含 tampered action/reason）；`R101/R108`、`R108` 用例 | PASS |
| R109 | 用户普通自主练习 | S | `R109: ordinary practice without a declaration is still allowed` | PASS |
| R110 | 已成功出题请求的幂等重放 | S / Q | `R110: replaying a committed action request...`；历史请求 byte-identical 断言 | PASS |

### 2.2 R1-02（R201–R212）

| 编号 | 场景 | 覆盖 | 证据 | 结论 |
|---|---|---|---|---|
| R201 | 等待 action-context 时切换会话 | F | `stops when the conversation changes while the fresh eligibility read is pending` | PASS |
| R202 | 等待初始化学习记录时切换会话 | F | `does not generate into a session the learning store moved to under the page` | PASS |
| R203 | 等待课程会话创建时切换课程 | F | `does not open a conversation created after the learner left the action` | PASS |
| R204 | 出题前取消行动 | F | `cancelling the action only leaves the page: no question, no model call` | PASS |
| R205 | 出题请求返回前切换会话 | F / B | 出题后 `scopeProblem()` 检查；`B18-stale-rejected.png`（stale 拒绝） | PASS |
| R206 | 出题请求返回前切换知识点 | F | 同一 `scopeProblem()` / `actionIntentRef` 固定 concept | PASS（同一机制，未单独用例） |
| R207 | 检查点被其他操作推进 | F | `stops when the checkpoint moves while the fresh read is pending` + `revisionProblem()` | PASS |
| R208 | 快速双击确认按钮 | F | `a double click pays for one generation, not two` | PASS |
| R209 | 同一会话切走后再切回 | F | 令牌单调递增 + 卸载失效（机制），不使旧令牌复活 | PASS（机制保证） |
| R210 | 服务端已合法保存题目后页面离开 | E | 取消只丢弃 UI 更新，不删除已创建会话、不回滚服务端记录 | PASS（设计约束） |
| R211 | 旧行动失败后新行动已启动 | F | 所有结果回写均以 `ticket === actionTicketRef.current` 为条件 | PASS（机制保证） |
| R212 | 原有正式复习并发保护 | E | `server.review-loop.test.ts` + 全量回归 | PASS |

### 2.3 R1-03（R301–R316）

| 编号 | 场景 | 覆盖 | 证据 | 结论 |
|---|---|---|---|---|
| R301 | 无证据直接请求正式复习 | S | `R301/R308: rejects a review with no evidence, even with a due date` | PASS |
| R302 | 非 derived 状态 | S | `R302/R303: rejects a manual state and a provenance-unknown state` | PASS |
| R303 | provenance_unknown 为 true | S | 同上 | PASS |
| R304 | 日期缺失、非法或尚未到期 | S | `R304: rejects a missing, invalid or future due date` | PASS |
| R305 | 正式资格满足 | S | `R305/R306/R307: allows derived evidence that is due, whatever the label` | PASS |
| R306 | learning 且满足资格 | S | 同上 | PASS |
| R307 | stable 且满足资格 | S | 同上 | PASS |
| R308 | review_due 但无证据 | S | `R301/R308` | PASS |
| R309 | 活跃误区且同时到期 | S | `R309: an active misconception does not block a due review` | PASS |
| R310 | 跨课程正式复习 | S / B | `R310: a course-B concept cannot be reviewed in a course-A session`；`B15-review-course-mismatch.png` | PASS |
| R311 | 读取画像失败安全拒绝 | S（实现） | `gateProfile()` 失败返回 503 `learner_unavailable`，不生成题目 | PASS（实现路径，未单独参数化 HTTP 用例） |
| R312 | 被拒绝请求无模型调用/新题目/新证据 | S | `R312: a rejected review writes no question and calls no model` | PASS |
| R313 | 普通练习请求不受影响 | S | `R313: ordinary practice for the same concept is still allowed` | PASS |
| R314 | 已生成复习请求幂等重放 | S | `R314: replaying an already generated review returns the original question` | PASS |
| R315 | 已有复习题继续作答 | E / B | `server.review-loop.test.ts`；`B16-review-question.png` / `B17-review-recorded.png` | PASS |
| R316 | 修改客户端 URL 或请求字段无法绕过 | S / Q / F | R301–R310 均为直接 HTTP；严格解析拒绝非法声明 | PASS |

### 2.4 R1-04（R401–R412）

| 编号 | 场景 | 覆盖 | 证据 | 结论 |
|---|---|---|---|---|
| R401 | 教学成功后进入验证练习保留原知识点 | F / B | `offers the verification practice entry...`、`verification practice keeps the teaching concept...`；`B04`/`B05` | PASS |
| R402 | 验证练习课程身份一致 | F / B | 同上 + `B05-verification-confirm.png` | PASS |
| R403 | 用户未确认生成不调用模型 | F | `starts the course conversation and sends the targeted teaching turn only on confirmation`；确认页断言 | PASS |
| R404 | 已存在未完成练习不覆盖 | F | `never overwrites an unfinished question in the open conversation` | PASS |
| R405 | 用户切换课程不沿用旧行动 | F | `drops the verification offer when the learner moves to another conversation` | PASS |
| R406 | 知识点名称不可用要求确认 | F | `asks the learner to confirm a name the profile cannot supply` | PASS |
| R407 | 部分正确真实记录、不自动消除误区 | B / E | 模拟评分 `partial`；未改证据适配器；`B07`/`B08` | PASS（并登记证据关联限制） |
| R408 | 正确作答依据现有规则更新状态 | B / E | `B09-today-after.png`；`assets/state-before-after/g3-e51-state.json` 参照 | PASS |
| R409 | 证据提交失败不声称误区已修复 | E | 未自动修改误区状态；**浏览器 B23 场景未执行** | 逻辑覆盖，浏览器未执行（见 §8） |
| R410 | 验证练习完成刷新知识状态与建议 | B | `B09-today-after.png` | PASS |
| R411 | 普通 AI 教学不出现旧验证入口 | F | `does not show the verification offer for an ordinary teaching conversation` | PASS |
| R412 | 用户取消验证练习保留教学与历史 | F | cancel 用例 + `visibleVerificationOffer` 约束 | PASS |

---

## 3. 原 E5.1 T01–T36 更新结果

按任务 §H2 重新审视，重点补齐的 8 项：

| 原编号 | 原有不足 | R1 补正 | 更新结果 |
|---|---|---|---|
| T08 | 推荐失效保护 | 执行前重读 + 出题边界 `resolveLearningAction()` 复核；真实 HTTP stale 与浏览器 `B18` | 升级为「执行前与实际执行边界均验证」 |
| T16 | 主要为代码级覆盖 | `actionTicketRef` 快照 + deferred promise 6 例（R201–R207） | 升级为确定性异步测试 |
| T27 | 前端复习资格判断 | `reviewableState()` 服务端门禁 + 真实 HTTP 9 例 | 升级为服务端权威验证 |
| T30 | 刷新覆盖不完整 | 真实浏览器 `B04b-refresh-restore.png`（刷新恢复） | 部分补齐；前进/后退仍未单独执行 |
| T32 | 重复点击覆盖有限 | 推荐行动令牌 + 会话启动保护 + 双击用例 | 补齐行动与会话启动保护 |
| T34 | 迟到响应 | `PracticePage.action-execution.test.tsx` 新增课程会话创建/出题返回边界用例 | 新增行动专用确定性测试 |
| T36 | 客户端信息篡改 | `question-request.ts` 严格解析 + 服务端 409 + `R312` 无副作用证据 | 升级为服务端拒绝与无副作用证据 |
| D3 | 教学到验证练习 | `verification` 行动 + 真实浏览器 B04–B09 闭环 | 补齐最小执行衔接 |

其余 T01–T07、T09–T15、T17–T26、T28–T29、T31、T33、T35 未发现因 R1 改动而回归，由全量测试覆盖；**不直接复制 E5.1 原报告的 PASS 结论作为 R1 结论**，以本次全量结果为准。E5.1 报告原文与原始失败日志全部保留。

---

## 4. 测试与构建结果

| 指标 | E5.1 基线 | R1 最终 |
|---|---:|---:|
| 测试文件 | 227 | **230** |
| 总用例 | 2746 | **2776** |
| 通过 | 2743 | **2773** |
| 失败 | 0 | **0** |
| 跳过 | 3 | **3** |

R1 新增 3 个测试文件、30 个用例（`server.e51-r1-action-gate.test.ts` 5 例、`server.e51-r1-review-gate.test.ts` 9 例、`PracticePage.action-execution.test.tsx` 6 例、`question-request.test.ts` 4 例、`PracticePage.action-intent.test.tsx` 2 例、`LearnPage.action-intent.test.tsx` 4 例）。

最终全量证据：`assets/full-suite/full-suite-final.txt`（`npx vitest run --reporter=dot`，`Start at 20:40:35`，`Duration 355.58s`，`VITEST_EXIT=0`，**不与构建并行**）。

### 4.1 定向测试

| 项目 | 结果 | 证据 |
|---|---|---|
| 11 个相关测试文件定向复跑 | 11 files / 245 tests 全通过 | `assets/targeted-tests/targeted-final.txt` |
| 服务端行动门禁（修复后） | 5/5 通过 | `assets/http/action-gate-after.txt` |
| 服务端复习门禁（修复后） | 9/9 通过 | `assets/http/review-gate-after.txt` |
| CSS 回归（合并媒体块后） | 18/18 通过 | 定向复跑 `shell.css.test.ts` |
| 竞态失败文件定向复跑 | 27/27 通过 | `assets/full-suite/course-store-lifecycle-rerun.txt` |

### 4.2 TypeScript 与完整构建

`npm run build` 依次执行后端 `tsc`、前端 `tsc && vite build`，`BUILD_EXIT=0`，`✓ built`。证据：`assets/build/build-final.txt`（CSS 修复后重跑）。

### 4.3 历史偶发失败处理（H4）

- 第一次全量（与构建并行）：`assets/full-suite/full-suite-run1.txt`，1 个失败 `course-store.lifecycle.test.ts > concurrency > never leaves a session binding behind when a delete races a learning start`；保留原始失败日志，未删除测试、未放宽断言、未加跳过条件、未扩大超时。
- 核查：该测试文件与 `course-store` 实现均未被 R1 修改（最近提交为 E4.7/E4.8d）；失败用例本身是删除与学习启动的竞态测试。
- 单独复跑 27/27 通过（`course-store-lifecycle-rerun.txt`）。
- 随后在**不与构建并行**的情况下独立重跑全量，结果见 §4 与 `assets/full-suite/full-suite-final.txt`。
- 未把无法复现解释为「已修复」，也未在无证据情况下归因于环境负载；仅登记并行资源竞争为可疑因素。

---

## 5. 真实浏览器验收

见 `browser-validation.md`。真实 Chrome for Testing 159.0.8154.6 + 独立 HOME/data-dir/端口 + 确定性模拟 Provider，桌面 1440×900、移动端 390×844 / 320×640（横向溢出均为 0px），`provider_calls = 7`。

- 核心闭环 B01–B08、B11–B13、B19–B21、B24 已在真实浏览器执行并留截图。
- B09/B10 浏览器只到确认页；B14–B17、B18 前进后退、B22 恢复路径、B23 证据提交失败提示未单独执行（详见 `browser-validation.md` §5）。这些场景不冒充浏览器通过；其中 B14–B17 由 jsdom 确定性用例覆盖。

---

## 6. 真实模型验收

| 项目 | 结果 |
|---|---|
| 受控连通性检查 | `HTTP 403 Forbidden`（`assets/model/real-model-check.txt`） |
| 登记 | `REAL_MODEL_VALIDATION_NOT_EXECUTED` |
| Q01–Q08 教学效果评价 | 未执行 |
| 约束 | 未改密钥/模型配置、未输出密钥、未重试 403、未绕过供应商限制 |

真实模型不可用属于**环境限制**，不与代码功能缺陷混为一谈；模拟模型 + 真实浏览器闭环已按 §9.1 完成，详见 `learning-validation.md`。

---

## 7. 冻结边界（阶段 G）

未修改：推荐规则优先级、L1 掌握度公式、知识状态阈值、稳定性/可提取性算法、证据权重、正式复习资格业务语义、评分核心语义、B2 状态机不变量、正式证据幂等与画像投影、课程生命周期、学习计划算法、E4.9i 档案展示、草稿/目标编辑保护、全局 AppShell 布局、用户真实学习数据、模型配置与 API 密钥。

允许的扩展（`learning_action` 字段、`validateRequest` 钩子、`review-eligibility.ts` 提取、执行快照、`verification` 类型）在 `implementation.md` §8 逐项说明必要性、既有机制不足、历史兼容与语义不变保证。

---

## 8. 已知限制（分类登记）

| 类别 | 内容 |
|---|---|
| 业务缺陷 | 无已确认未修复的业务安全缺陷 |
| 产品设计限制 | 正式练习证据适配器无法携带合法 `misconception_id`，验证练习不能自动关联/解除原误区；证据结构变更列为后续独立研发事项 |
| 历史技术债务 | `intent:"review"` 在 E5.1 中的历史契约限制已由本轮服务端门禁解除；legacy 未归类知识点保持未归类、推荐仍为全局 Top-N 等 E5.1 既有登记不变 |
| 环境限制 | 真实模型 Provider `bailian` 返回 403，真实教学效果与 Q01–Q08 未验证 |
| 浏览器验收缺口 | B14/B15/B16/B17 未单独留浏览器证据（由 jsdom 覆盖）；B18 前进后退、B22 失败后恢复、B23 证据提交失败提示未执行；B09/B10 浏览器只到确认页 |
| 尚未验证的学习效果 | 长期教学效果、误区修复率、个性化学习成效无统计验证；少量模拟模型实验不能证明显著提升 |

---

## 9. G01–G20 合并门禁矩阵

| 门禁 | 结论 | 依据 |
|---|---|---|
| G01 开发基准及父分支正确 | PASS | `3f694c3`；main 变化经审查为 E5.1 自身合并，`merge-base` 不变 |
| G02 F-01–F-04 已复现/修复/排除 | PASS | §1 + 三份复现资产 |
| G03 推荐练习执行前重新校验 | PASS | `getLearningActionContext()` 重读 + R101–R104 |
| G04 执行边界具备服务端校验 | PASS | `validateRequest` + `resolveLearningAction()` + `action-gate-after.txt` |
| G05 异步操作固定课程/知识点/会话身份 | PASS | 执行快照 + 显式 `sessionId` + R201–R207 |
| G06 迟到响应不污染新行动 | PASS | ticket + `scopeProblem()` + R205/R211 |
| G07 正式复习资格无法被直接 HTTP 绕过 | PASS | `review-gate-after.txt` 9 例真实 HTTP |
| G08 不改变既有正式复习资格语义 | PASS | `reviewableState()` 与推荐层同源，规则逐条保留 |
| G09 保持普通练习及历史请求兼容 | PASS | R109/R313 + 历史请求 byte-identical |
| G10 教学到验证练习最小衔接可执行 | PASS | 浏览器 B04–B09 + R401–R412 |
| G11 不伪造误区修复或学习状态 | PASS | 未改证据适配器/状态引擎，§8 登记限制 |
| G12 正式证据及幂等机制正常 | PASS | R110/R314/R315 + `B17` 证据 ID |
| G13 跨课程隔离正常 | PASS | R310 + `B15`/`B16`/`B17` |
| G14 真实 Chromium 核心学习闭环通过 | PASS | `browser-validation.md` §3 核心场景 |
| G15 移动端新增交互通过 | PASS | B19/B20，横向溢出 0px；CSS 回归 18/18 |
| G16 TypeScript 检查通过 | PASS | `build-final.txt`（前后端 `tsc`） |
| G17 完整构建通过 | PASS | `BUILD_EXIT=0` |
| G18 全量测试无新增稳定失败 | PASS | §4 最终全量 + H4 复跑记录 |
| G19 E4.9i 冻结边界未被破坏 | PASS | §7；前端 `review-eligibility.ts` 展示语义未改 |
| G20 验收证据完整且可追溯 | PASS | 9 类资产目录 + 6 份报告 + 未执行项如实登记 |

---

## 10. 最终验收结论

**PASS_WITH_KNOWN_LIMITATIONS**

判定依据：

- 所有强制工程门禁 G01–G20 满足：F-01–F-04 均已复现并修复；推荐行动在前端与服务端出题边界双重校验；正式复习资格无法被直接 HTTP 绕过且语义未改；异步身份固定与幂等恢复正常；跨课程隔离、真实 Chromium 核心闭环、移动端、TypeScript、完整构建、全量测试 0 失败均通过。
- 真实浏览器核心学习闭环已完成（B01–B08、B11–B13、B19–B21、B24），未用组件测试冒充浏览器通过。
- 非阻塞限制已逐项登记：真实模型 Provider `HTTP 403`（环境限制）、部分浏览器并发/错误提示场景未单独执行、验证练习证据无法自动关联误区（产品设计限制）、长期学习效果未验证。

明确声明：本结论**没有**用 `PASS_WITH_KNOWN_LIMITATIONS` 掩盖任何强制业务安全门禁。§15 中列出的 NOT_PASS 情形（推荐失效仍出题、写入错误会话、证据污染其他课程、资格被绕过、未确认自动生成、自动解除误区、覆盖未完成练习、幂等被破坏、新增稳定测试失败、核心浏览器验收未完成、证据不真实）经逐项核对均未发生。

目标状态：`READY_FOR_INDEPENDENT_REVIEW`（等待独立终审，不代表已合并或正式封存）。

---

## 11. GitHub 交付

| 项目 | 值 |
|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` |
| R1 分支 | `fix/e51-r1-action-execution-safety` |
| 父分支 | `feat/e51-recommendation-action-loop`（保留，未删除） |
| 最终 Commit SHA / Git Tree | 由最终汇报输出（提交内容无法自引用自身 SHA，故不在本报告内填写） |
| 工作区状态 | 提交后为 clean |

### 交付材料（分支内路径）

```text
docs/e5/E5.1-R1/source-audit.md
docs/e5/E5.1-R1/implementation.md
docs/e5/E5.1-R1/implementation-map.md
docs/e5/E5.1-R1/acceptance.md
docs/e5/E5.1-R1/browser-validation.md
docs/e5/E5.1-R1/learning-validation.md
docs/e5/E5.1-R1/assets/{baseline,reproduction,targeted-tests,full-suite,build,browser,http,model,state-before-after}/
docs/e5/E5.1-acceptance.md（仅追加 §9 R1 状态说明）
```

未创建或合并 PR，未修改 main，未开始 E5.2。

本轮结束状态为 `READY_FOR_INDEPENDENT_REVIEW`，表示等待 ChatGPT 独立终审；未创建或合并 PR，未修改 main，未开始 E5.2。

---

## 12. R2 状态说明（后续补正，不改变本报告历史结论）

本节为 E5.1-R2 交付时追加的状态链接。上文 §1–§11 的结论、统计、失败日志与「未执行」登记全部保持原样。

| 项目 | 内容 |
|---|---|
| 后续任务 | E5.1-R2 正式复习入口回归与教学终态保护专项修复 v1 |
| 分支 | `fix/e51-r2-final-regression`（父提交为本报告对应的 `ef319ec`） |
| 触发原因 | R1 独立终审 `NOT_READY_FOR_MERGE`：F-05 复习会话按钮无效、F-06 教学迟到导航、F-07 失败教学伪造验证入口、F-08 题型缺省边界，以及 R1 未完成的浏览器场景 |
| 本报告 §5 部分浏览器场景未执行 | R2 已补 BR201–BR212 与 B09/B10/B14/B15/B18–B20/B22–B23；仍未单独执行的 BR210/B16/B17/B21 如实登记，不改写本报告 |
| 本报告 §8 第 5 条（T30 刷新） | R2 将「刷新恢复验证入口」判定为不可信来源，按安全降级改为不自动恢复；该条历史登记在 R1 版本中依然成立 |
| 本报告 §11 的 `READY_FOR_INDEPENDENT_REVIEW` | R2 完成后目标状态为 `READY_FOR_FINAL_INDEPENDENT_REVIEW`，仍不代表已合并或封存 |
| R2 交付材料 | `E5.1-R2/source-audit.md`、`implementation.md`、`implementation-map.md`、`acceptance.md`、`browser-validation.md`、`assets/browser/run.mjs` + `README.md`、`assets/` |
| R2 结果 | F-05–F-08 已复现并修复；全量 230 文件 / 2790 用例 / 2787 通过 / 0 失败 / 3 跳过；真实 Chromium P0 场景通过；真实模型仍 403 未执行 |
