# 工程门禁验证（F04 / T04 / T05）

本文件记录本次收尾实际执行的工程门禁：类型检查、生产构建、git 卫生检查、候选绑定，以及定向回归与全量回归。所有结果都来自本目录 `assets/` 下的原始输出，未执行的项明确标注。

## 1. 类型检查（显式退出码）

执行方式：`npx tsc -p <tsconfig> --noEmit`，stdout/stderr 分别落盘（即使为空也保留）。

| 目标 | 命令 | stdout | stderr | 退出码 | 证据 |
| --- | --- | --- | --- | --- | --- |
| 后端 | `npx tsc -p apps/learning-agent/tsconfig.json --noEmit` | 0 字节 | 0 字节 | **0** | `assets/typecheck/backend-tsc.txt`（含 `TSC_BACKEND_EXIT=0`）、`backend-tsc.stdout.txt`、`backend-tsc.stderr.txt` |
| 前端 | `npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit` | 0 字节 | 0 字节 | **0** | `assets/typecheck/frontend-tsc.txt`（含 `TSC_FRONTEND_EXIT=0`）、`frontend-tsc.stdout.txt`、`frontend-tsc.stderr.txt` |

空输出不等于「未执行」：两个空文件即本次运行的完整 stdout/stderr，退出码单独记录在汇总文件中。

## 2. 生产构建

`npm run build`（后端 `tsc` + 前端 `tsc && vite build`）：

```text
> my-learning-agent@0.7.0 build
> npm --workspace my-learning-agent run build && npm --workspace my-learning-agent-web run build
> my-learning-agent@0.7.0 build
> tsc
> my-learning-agent-web@0.7.0 build
> tsc && cross-env NODE_OPTIONS=--max-old-space-size=8192 vite build
vite v6.4.2 building for production...
✓ 6022 modules transformed.
...
✓ built in 33.52s
BUILD_EXIT=0
```

完整日志：`assets/build/build.txt`（57520 字节）。构建产物 `apps/learning-agent/web/dist` 为 gitignored，未入库；F03 浏览器验证使用本次构建产物。

## 3. Git 卫生检查

命令与结果（完整输出见 `assets/git/diff.txt`）：

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 空白错误 | `git diff --check` | exit 0（仅一条 LF→CRLF 提示，非空白错误） |
| 暂存区空白错误 | `git diff --check --cached` | exit 0 |
| 工作区统计 | `git diff --stat 8319c57` | 2 files changed, 41 insertions(+), 11 deletions(-) |
| 工作区文件列表 | `git diff --name-status 8319c57` | `M server.e48-workbench.test.ts`、`M MarkdownArtifact.test.tsx` |
| 工作区状态 | `git status --short` | 2 个修改（均为测试）+ 3 个未跟踪路径（见下） |

工作区状态（`assets/git/status.txt`）：

```text
 M apps/learning-agent/src/server.e48-workbench.test.ts
 M apps/learning-agent/web/src/react/MarkdownArtifact.test.tsx
?? apps/learning-agent/src/server.g11-commit-boundary.test.ts
?? docs/e5/E5.2-B1-Final-Review/
?? docs/e5/E5.2-B1-G11-Closure/
```

注：`git diff --stat/--name-status 8319c57` 只列**已跟踪**文件，因此不含未跟踪的 `server.g11-commit-boundary.test.ts` 与本目录；未跟踪文件清单由 `git status --porcelain -uall` 记录在同一证据文件末尾。收尾提交时新增/修改的文件见 `final-report.md`。

## 4. 候选绑定

| 字段 | 值 | 证据 |
| --- | --- | --- |
| Branch | `fix/e52-b1-g11-session-archive-commit` | `assets/git/refs.txt` |
| Candidate Commit SHA | `8319c578edc98ff6bab763d4824b83322be8de50` | `assets/git/refs.txt` |
| Candidate Git Tree SHA | `a943fbd055c98619675fb1dbe88a97c78a79bf1c` | `assets/git/refs.txt` |
| Main Commit SHA（分支基点 `origin/main`） | `b9f81d82d78829131871ca368b25a4ce304cfa27` | `assets/git/origin-main.txt` |
| 本地 `main`（未触碰） | `19e16e41ddc067efccd96885e3355b4be66ecd4f` | `assets/git/refs.txt` |
| 生产文件改动（相对 `b9f81d8`） | 4 个（见 `baseline-audit.md` §3） | `assets/git/branch-diff.txt` |
| 测试文件改动（相对 `b9f81d8`） | 4 个（2 改 2 增） | `assets/git/branch-diff.txt` |
| 本次收尾新增/修改（未提交） | 2 个测试修改、1 个新测试、2 个文档目录 | `assets/git/status.txt` |

说明：上表的候选 SHA 指被验证的代码版本（`8319c57`）。本次收尾只改测试与证据文档，不改生产代码；收尾提交的实际 SHA/tree 与验证见 `final-report.md` §9（`git diff --name-status 8319c57 3c977a9` 无生产文件）。

## 5. 定向回归（T04 第一步）

```powershell
npx vitest run apps/learning-agent/src/learning/record-store.test.ts apps/learning-agent/src/learning/question-service.test.ts apps/learning-agent/src/server.g11-archive-commit.test.ts apps/learning-agent/src/server.session-archive.test.ts apps/learning-agent/src/server/session-archive-store.test.ts apps/learning-agent/src/learning/answer-service.test.ts apps/learning-agent/src/server.e48-workbench.test.ts apps/learning-agent/web/src/react/MarkdownArtifact.test.tsx apps/learning-agent/src/server.g11-commit-boundary.test.ts
```

| 指标 | 结果 |
| --- | --- |
| 文件 | 9 passed (9) |
| 用例 | 184 passed (184) |
| 失败 | 0 |
| 跳过 | 0 |
| 耗时 | 25.63s |
| 退出码 | 0（`TARGETED_EXIT=0`） |
| 证据 | `assets/targeted-tests/targeted.txt` |

## 6. 全量回归（T04 第二步）

`npx vitest run`，代码版本 `8319c57` + 上述测试/文档改动，工作区状态见 §3。

| 指标 | 结果 |
| --- | --- |
| 文件 | **247 passed (247)** |
| 用例 | **3038 passed \| 3 skipped (3041)** |
| 失败 | **0** |
| 跳过 | 3 |
| 开始时间 | 15:05:03 |
| 耗时 | 289.36s |
| 退出码 | 0（`FULL_SUITE_EXIT=0`） |
| 证据 | `assets/full-suite/full-suite.txt`（141109 字节） |

失败文件/用例：无。硬停止规则未触发（首次全量即零失败，无需归因—最小修复—重跑流程）。

## 7. 跳过数变化 3 → 1 的解释

任务书写的是「跳过数 3→1」。实际核对后，**本轮收尾的全量是 3 skipped**，与 B1-Final-Review 的基线（3 skipped）一致；出现 1 skipped 的是原 G11 运行。两者差异全部来自**环境条件性跳过**，不是本轮改动新增或减少了测试覆盖。

| 运行 | 跳过 | 来源 |
| --- | --- | --- |
| 原 G11 全量（`docs/e5/E5.2-B1-G11/assets/tests/full-suite-after.txt`） | 1 | `file-store.test.ts` 的 win32 0o600 用例；`static-serve.test.ts` 的两个文件符号链接用例**当时实际执行了**（该环境支持文件符号链接） |
| B1-Final-Review 全量（`docs/e5/E5.2-B1-Final-Review/assets/tests/full-suite-review.txt`） | 3 | `static-serve.test.ts` 2 + `file-store.test.ts` 1 |
| 本次收尾全量 | 3 | 同上 |

跳过条件（源码）：

- `apps/learning-agent/src/server/static-serve.test.ts:163`：`it.skipIf(!fileSymlinks.supported).each([["br", ".br"], ["gzip", ".gz"]])` —— 需要真实**文件**符号链接；
- `apps/learning-agent/src/storage/file-store.test.ts:101`：`it.skipIf(process.platform === "win32")` —— 0o600 权限语义在 Windows 上不可用。

本机探测（`assets/full-suite/skip-sources.txt`）：

```text
file symlink: unsupported EPERM
platform= win32
CI= undefined
INNO_TEST_REQUIRE_FILE_SYMLINKS= undefined
```

`test-utils/symlink-capability.ts` 的 `fileSymlinkCapability()` 只在 CI 或 `INNO_TEST_REQUIRE_FILE_SYMLINKS=1` 时把「不支持文件符号链接」升级为失败；本机为非 CI、未设置该变量，因此这两例按设计标记为未执行（测试名会带 `[not run: file symlinks unavailable (EPERM)]`）。这 3 个跳过都不是本轮新增的，也不是被跳过的 G11 相关测试（G11 的归档队列测试全部执行并通过）。

结论：本轮全量为 **0 失败**；3 个跳过均为既有、环境条件性、与本改动无关的用例，且已登记为 L08 的相邻限制（见 `known-limitations.md`）。

## 8. 本次收尾未执行的门禁

- 未做故障注入（归档写失败、进程崩溃）——只按源码路径判定（L02/L05，见 `known-limitations.md`）；
- 未做跨进程并发压测（L01）；
- 未在 CI 环境（文件符号链接可用、`INNO_TEST_REQUIRE_FILE_SYMLINKS=1`）复跑——本机不具备条件，如实标注为未执行，而不是当作通过。
