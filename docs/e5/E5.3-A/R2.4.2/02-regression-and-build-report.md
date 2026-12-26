# E5.3-A-R2.4.2 回归与 Alpha.4 最终重新打包报告

## 1. 验证环境与基线

- 工作区：`D:\wo\code\MLA-Build-alpha.3-6ae1597\source`
- 分支：`feat/e53-a-r24-alpha4`
- 起始 HEAD：`4236c165479ef7d17ca35dd53bed1a19a8e203e9`（保留，不重写历史）
- 版本：`0.8.0-alpha.4`（未正式发布，根 / 后端 / 前端 `package.json` 与 `package-lock.json` 均不变）
- 旧 R2.4.1 候选包已归档到 `D:\wo\code\MLA-Build-alpha.3-6ae1597\alpha.4-r241-artifacts\`：
  - `My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe`（165,400,294 字节）
  - SHA-256：`b4b0f9522a3873e6e1f2c41118e8c649b73c56a2fdfdfb79f4ae125359a9f210`（归档后独立复算一致）
  - 同目录保留旧 `blockmap`、`SHA256SUMS.txt`、`build-manifest.json`、`latest.yml`
- 早前归档未改动：`alpha.3-artifacts\`、`alpha.4-r24-pre-fix-artifacts\`
- 本轮未读取真实用户学习数据、未自动迁移历史数据、未在当前真实账户安装/卸载、未调用真实模型 API（0 次）、未修改系统安全设置、未上传 GitHub Releases、未推送远程、未进入 E5.3-B。

## 2. 复现、修复与实际数据对照

先写失败测试再修复：新增 F18–F30 首次运行 `12 failed | 1 passed (13)`（`.tmp/r242-first.log`），复现 P0-01 跨课程事件写入成功、P0-02 讲解后 `CONCEPT_UNCLASSIFIED_TARGET`、P0-03 固定增量。修复后 `.tmp/r242-f18-f30-pass.log`：`13 passed (13)`。

实际前后数据对照见 `01-event-course-isolation-fix.md` §1.1，脚本 `.tmp/r242-compare.mjs`，原始输出 `.tmp/r242-before-data.json`（R2.4.1 编译产物 `.tmp/r242-before-dist`）与 `.tmp/r242-after-data.json`（R2.4.2 新构建产物）：

| 指标 | 修复前 | 修复后 |
| --- | --- | --- |
| 数学会话跨课程 `exercise_attempt` | `recorded` | `CONCEPT_COURSE_MISMATCH` |
| Python 掌握度 | `0.2761 → 0.3061` | `0.2761 → 0.2761` |
| 事件账本增量 | `1 → 2` | 保持 `1` |
| 讲解后知识点 `course_id` | `null` | 数学课程 ID |
| 讲解后用名称「变量」记录证据 | `CONCEPT_UNCLASSIFIED_TARGET` | `recorded` |
| 错误练习掌握度 | `0.05 → 0.08`（`+0.03`） | `0.05 → 0.05` |

## 3. F18–F30 结果

| 编号 | 结果 | 关键断言 |
| --- | --- | --- |
| F18 | PASS | 数学会话经 `record_learning_event` 写 Python ID 返回 `CONCEPT_COURSE_MISMATCH`，账本与档案不变 |
| F19 | PASS | 跨课程 `exercise_attempt` 不改变目标课程掌握度、证据列表、复习时间、误区与事件账本 |
| F20 | PASS | 空档案同课程 `concept_explained` 创建课程归属；随后用名称「变量」记录证据成功并复用同一 ID |
| F21 | PASS | 讲解 → 练习 → 证据全部成功；原 ID 与名称解析到同一状态 |
| F22 | PASS | 讲解本身不提高掌握度（`0.05`） |
| F23 | PASS | 多知识点含跨课程目标整体拒绝，无部分提交、无新状态 |
| F24 | PASS | 伪造 `session_id` / `course_id` 被运行时事实覆盖；真实归属为数学课程 |
| F25 | PASS | 未归类、归档、解析异常、绑定变化分别安全拒绝；历史未归类状态不被自动认领 |
| F26 | PASS | `rebuildLearnerProjection` 与复制目录模拟重启后课程归属、掌握度一致 |
| F27 | PASS | 错误练习无 `+0.03`，掌握度不高于基线 |
| F28 | PASS | 同一答题经事件工具 + 证据工具与仅经证据工具的掌握度一致，无二次计分 |
| F29 | PASS | 真实 `registerLearningExtension` + `CourseStore` + 真实会话绑定端到端工具组合；两个课程知识点互不污染 |
| F30 | PASS | Python / 数学两门同名知识点各自完成 讲解 → 练习 → 批改 → 证据 → 档案 → 重启，任一方行为不改变另一方数据 |

F07–F17（R2.4.1 严格课程归属校验）：`11 passed`，未放宽。

## 4. 类型检查、构建与测试

- `npx tsc --noEmit -p apps/learning-agent/tsconfig.json`：通过
- `npx tsc --noEmit -p apps/learning-agent/web/tsconfig.json`：通过
- `npx tsc --noEmit -p electron/tsconfig.json`：通过
- `npm run build`：通过（后端 tsc + 前端 tsc + Vite）
- `npx vitest run` 全量（最终，`.tmp/r242-full-pass.log`）：`295 passed` 测试文件，`3656 passed | 3 skipped | 0 failed`，耗时 771.97s
  - 相对 R2.4.1 基线（294 files / 3642 passed | 3 skipped | 0 failed）：新增 1 个测试文件、+14 项测试（F18–F30 共 13 项 + `auto-profile.test.ts` 新增 1 项）
  - 首次全量并行执行曾出现 `answer-service.test.ts` 3 项失败（`P1-4 ... Test timed out in 5000ms`、`P1-1 ... expected false to be true`、`finalizeAttempt ... 学习记录写入失败`，`/tmp/r242-full.log`）。这些用例与本次改动的生产代码无交集；单独复跑 `answer-service.test.ts` 为 `35 passed`，低并发定向组 `--maxWorkers=2` 为 `157 passed`，最终默认并发全量重跑为 `0 failed`。判定为并行负载下的既有偶发超时，如实记录两次结果，未放宽任何断言。
- 定向回归组（`--maxWorkers=2`，12 文件 / `157 passed`）：`memory/learner` 全目录、`answer-service`、`scoring`、`evidence-adapter`、`evidence-recovery`、`diagnosis-decoupling`、`diagnostic-assessment`、`repair-cycle`、`repair-continuation`、`diagnostic-plan`、`diagnostic-snapshot`、`diagnostic-recovery`、`learning-extension`
- 其他定向：`learning-event-course-isolation.test.ts` 13 passed；`concept-course-isolation.test.ts` 11 passed
- 真实模型 API 调用：`0` 次

## 5. 源码提交与打包环境

- 构建 commit（干净的生产源码提交）：`d8ef7487c43af1a421b831c4b2917121a16c60ff`
  - `fix(learner): 统一学习事件与学习证据的课程归属并移除错误练习奖励 (E5.3-A-R2.4.2)`
- 打包前 `git status --porcelain` 为空；`build-manifest.json` 记录 `workingTreeDirtyAtVerification: false`、`gitCommitAtVerification: d8ef748…`
- 构建环境说明：本会话默认 `node` 为 v22.23.4 / npm 10.9.9，在该环境下 `npm run desktop:dist:win` 连续两次失败于 electron-builder 26.8.1 依赖树收集 `No JSON content found in output`。核对 R2.4.1 成功构建的 `build-manifest.json`（node 24.14.0 / npm 11.9.0）后，用 `PATH="/d/wo/node:$PATH"` 恢复原构建环境（`v24.14.0` / `11.9.0`），未改动任何生产源码与打包配置，`npm run desktop:dist:win` 成功。
- 构建命令：`npm run desktop:dist:win`；校验命令：`npm run desktop:verify:win`（均使用上述原构建环境）
- 构建时间（UTC）：`2026-12-26T01:25:57Z` → `2026-12-26T01:26:15Z`

## 6. 新安装包

- 路径：`D:\wo\code\MLA-Build-alpha.3-6ae1597\source\dist-electron\My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe`
- 文件大小：`165,400,415` 字节（`157.7` MiB，较旧包 `+121` 字节）
- SHA-256：`a5ce6a07d4d1622bc74f59576f765b95f00cedc339249ff913fef7b625abfe94`（`sha256sum`、`Get-FileHash -Algorithm SHA256`、`SHA256SUMS.txt`、`build-manifest.json` 四方一致）
- VersionInfo：`ProductVersion=0.8.0-alpha.4`、`FileVersion=0.8.0-alpha.4`
- 签名状态：`NotSigned`（`Get-AuthenticodeSignature` 与 `desktop:verify:win` 一致）
- `latest.yml`：`sha512: dWLrSi00PEFeUNYIoUCXv7DpPNrz6XLYklGTKEQwbsLA46ZPo8o6lvTEBLElefyzV6MzIzjvk5tcMJQTendl6Q==`、`size: 165400415`、`releaseDate: 2026-12-26T01:25:59.955Z`
- `desktop:verify:win`：通过（`app.asar` 20,143 条目，103 个解包文件，PE 有效，运行文件齐全，未发现密钥/用户数据/开发目录，依赖闭包校验 OK）
- **包内修改的生产运行文件核对**（`.tmp/r242-asar-check.mjs`，输出 `.tmp/r242-asar-check.json`）：`app.asar` 内以下文件与本地新构建产物 SHA-256 逐一一致：
  | 文件 | SHA-256 |
  | --- | --- |
  | `apps/learning-agent/dist/memory/learner/learner-tools.js` | `b90f8d5ffc5fd1ca09f464d165b0655311ba19279f353c1cc5e4cf0307dba48c` |
  | `apps/learning-agent/dist/memory/learner/auto-profile.js` | `58658907e161a72a5f23c7cb7d2415fca4677c151e81a69998e5c1ec40cdf265` |
  | `apps/learning-agent/dist/memory/learner/evidence.js` | `f52e11219dc7269467e68f91746b2e1c22d0bb5fdf9d50fb59b3936704fe0658` |
  | `apps/learning-agent/dist/memory/learner/types.js` | `b5bd23e07aa1096765daaf0a7af762922ee445fa4d38fa1d5cd4cbe349241a9f` |
  | `apps/learning-agent/dist/server.js` | `af8e3b1b3e06542a5979251cb605499ac299f3cc074c9bd2ce66c73b910a19d5` |
  - 关键标记核验：`resolveTrustedCourse`、`event.course_id`、`event.course_id ?? event.evidence?.course_id` 存在；`exercise_attempt: 0.03` 不存在（`noFixedAttemptReward: true`）；`markersOk: true`、`allMatch: true`

## 7. 未执行项（NOT RUN）与后续

- 真实 Windows 安装、覆盖升级、卸载、重装数据保留：**NOT RUN**（安全边界禁止在当前真实账户执行）
- 真实桌面窗口全流程与真实模型教学/出题/批改回归：**NOT RUN**（真实模型调用预算为 0）
- 历史未归类知识点/证据/误区的自动迁移或合并：**未执行且按边界禁止**；本轮只保证新建事件携带可信归属，不追溯改写历史数据
- 整体掌握度算法设计变更：**未涉及**。本轮只移除启发式固定奖励并统一事件归属，正式评分公式、证据权重、误区状态机均未改动，无需单独扩大范围
- 完成后停止，等待 Codex 独立复核。
