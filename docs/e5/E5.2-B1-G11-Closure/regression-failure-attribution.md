# 全量失败归因（F01 / T01）

任务要求：把原 G11 全量运行（`docs/e5/E5.2-B1-G11/assets/tests/full-suite-after.txt`）中的两个失败，各自归入且只归入以下一类，并给出证据：G11_REGRESSION / PRE_EXISTING_TEST_DEFECT / PRE_EXISTING_PRODUCTION_DEFECT / ENVIRONMENT_SENSITIVE_TEST / NOT_YET_DETERMINED。

## 结论

| # | 失败用例 | 归因 |
| --- | --- | --- |
| 1 | `server.e48-workbench.test.ts > E4.8a — course status gates chat writes > allows an in_progress course to continue chatting` | **PRE_EXISTING_TEST_DEFECT** |
| 2 | `MarkdownArtifact.test.tsx > MarkdownArtifact > keeps an HTML artifact when it is followed by an SVG artifact` | **PRE_EXISTING_TEST_DEFECT** |

两者都**不是** G11_REGRESSION：在未应用 G11 修复的基线上可复现，且失败机制与归档/提交边界无关。两者的失败都来自测试自身对异步行为做了过强假设，生产行为符合设计；因此不是 PRE_EXISTING_PRODUCTION_DEFECT。

## 失败 1：e48-workbench `providerCalls` 期望 2 实得 1

### 证据链

| 步骤 | 观察 | 证据 |
| --- | --- | --- |
| 原 G11 全量运行 | 失败：`expected 2 to be 1`（`providerCalls` 期望 +1，实得 +2） | `docs/e5/E5.2-B1-G11/assets/tests/full-suite-after.txt:172`、`:1217` |
| 基线工作树（`b9f81d8`，**无 G11 生产改动**）单文件运行 | 同样失败：`expected 2 to be 1`，13568ms | `assets/baseline-tests/e48-baseline.txt` |
| 基线工作树带探针单文件运行（只跑该用例，其余跳过） | 同样失败；探针打印两次 Provider 请求体 | `assets/failure-attribution/e48-probe-baseline.txt` |
| 当前分支首次单文件运行（修复前） | 同样失败 | `assets/candidate-tests/e48-first-run.txt` |

### 根因（由探针请求体直接证明）

`assets/failure-attribution/e48-probe-baseline.txt` 中两次调用：

1. `call#1`：系统提示为学习助手主提示 + 用户消息「讲一下闭包」——这是被测的那一次聊天轮；
2. `call#2`：请求体是「请用一句简短的中文短语概括下面学习对话中用户的学习目标或任务……」——这是 `server.ts` 的 `maybeAutoGenerateTopic` 后台自动标题调用（`apps/learning-agent/src/server.ts:421`，由 `server.ts:806` 注册进聊天管线），是**第二次合法**的模型调用。

测试用全局 `providerCalls` 计数断言「聊天轮恰好到达模型一次」，但它无法区分聊天轮与后台标题轮；后者是否在该断言执行前落地，取决于异步调度时序——这不是产品承诺的顺序。因此断言偶发失败，且与 G11 改动无关（基线同样复现）。

### 修复（只改测试，不改生产）

`apps/learning-agent/src/server.e48-workbench.test.ts`：

- 在 Provider 中读取请求体，用标题提示的稳定前缀 `TITLE_PROMPT_MARKER = "概括下面学习对话中用户的学习目标或任务"` 分类，新增 `chatCalls` 只统计非标题调用；
- 全部「模型是否被调用 / 调用几次」的断言从 `providerCalls` 改为 `chatCalls`。

这样测试仍然证明「该聊天轮恰好到达模型一次」，并且在重复教学调用时仍会失败（不是把 1 改成 2，也不是加超时或跳过）。`providerCalls` 保留为原始计数，仅不再用于断言。

修复后：9/9 通过（`assets/failure-attribution/e48-after-fix.txt`，10.21s），并在后续定向回归与全量中稳定通过。

## 失败 2：MarkdownArtifact HTML/SVG 产物断言 `expected null not to be null`

### 证据链

| 步骤 | 观察 | 证据 |
| --- | --- | --- |
| 原 G11 全量运行 | 失败；失败快照中 artifact 块仍是 `is-loading` 骨架，没有 `iframe` | `docs/e5/E5.2-B1-G11/assets/tests/full-suite-after.txt:781`、`:1102` 起（快照含 `class="…--artifact is-loading"`，见 `:1137`） |
| 基线工作树（`b9f81d8`）单文件运行 | 25/25 通过（顺序执行、无并行负载），38518ms | `assets/baseline-tests/markdown-artifact-baseline.txt` |
| 当前分支单文件运行 | 25/25 通过 | `assets/candidate-tests/markdown-artifact-candidate.txt` |
| 当前分支 web project 整体运行 | 68/68 文件、1009/1009 用例通过 | `assets/candidate-tests/web-project-candidate.txt` |
| 修复后全量运行（本次收尾） | 247/247 文件、3038 passed \| 3 skipped、exit 0，该用例在并行负载下通过 | `assets/full-suite/full-suite.txt` |

### 根因

`apps/learning-agent/web/src/react/markdown/special-renderers.tsx:156-160` 的 HTML/SVG 渲染器是 `lazy(() => import("./ArtifactRenderers.js"))` 懒加载 chunk，加载期间渲染 `is-loading` 骨架。测试用 testing-library `waitFor` 默认 1s 预算等待 iframe 出现；在全量并行负载下，该模块 import 可能超过 1s，`waitFor` 在骨架阶段超时并报 `expected null not to be null`。单文件运行（无并行负载）稳定通过，因此这是**测试对懒加载导入时序的假设过强**，不是渲染逻辑回归。G11 改动不触及前端 markdown 渲染代码（分支 diff 无前端生产文件，见 `baseline-audit.md` §3）。

### 修复（只改测试，不改生产）

`apps/learning-agent/web/src/react/MarkdownArtifact.test.tsx`：

- `beforeAll` 改为 `Promise.all([preloadMermaidMarkdownRuntime(), import("./markdown/ArtifactRenderers.js")])`，显式预加载懒加载 chunk，使 import 在用例开始前完成（60s 预算沿用原值）；
- 该用例的 `waitFor` 给出显式 `{ timeout: 10_000 }`，对应「等待一次模块导入」而不是猜测睡眠。

修复后：25/25 通过（`assets/failure-attribution/markdown-artifact-after-fix.txt`，9.08s），并在后续全量中稳定通过。

## 为什么不是 G11_REGRESSION

1. 两个失败在**未应用 G11 生产改动**的基线 worktree（`b9f81d8`）上都可复现（失败 1）或可由代码路径证明与本改动无关（失败 2：分支 diff 不含前端生产文件）。
2. 失败机制分别是「后台标题调用计入全局计数」与「懒加载 chunk 超过 waitFor 默认预算」，都不经过 `sessionWritable` / `withArchiveMetadataLock` / 归档路由。
3. 修复均只动测试，生产代码零改动；修复后定向与全量均通过。

## 为什么不是 PRE_EXISTING_PRODUCTION_DEFECT

- 失败 1：第二次调用是产品设计的后台自动标题（`maybeAutoGenerateTopic`），不是重复教学；测试的分类方式错误，生产无缺陷。
- 失败 2：懒加载 + 骨架是产品设计（`special-renderers.tsx` 注释说明了冷历史打开时的降级策略），慢导入只导致加载态持续更久；测试预算不足，生产无缺陷。

## 原始日志中的失败摘要

原全量日志的 `Failed Tests 2` 摘要同时保留了两次失败的堆栈与 DOM 快照：

- 失败 2：`full-suite-after.txt:1102` 起，快照中的 artifact 块为 `class="…--artifact is-loading"`（`:1137`、`:1176`），骨架文本为「正在加载预览…」，超时位置为测试文件 `:150`（`waitFor` 默认 1s 预算）；
- 失败 1：`full-suite-after.txt:1217` 起，`providerCalls` 期望 1 实得 2（测试文件 `:253`）。

上述行号均取自原日志，未改写。
