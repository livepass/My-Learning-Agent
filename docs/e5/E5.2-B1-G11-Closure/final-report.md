# G11 收尾最终报告

本文件汇总 E5.2-B1-G11 收尾（F01–F05）的交付字段。所有数值均可由同目录 `assets/` 下的原始输出复核；未执行项单独标注。

## 1. 交付字段

| 字段 | 值 |
| --- | --- |
| Branch | `fix/e52-b1-g11-session-archive-commit` |
| Candidate Commit SHA（被测代码版本） | `8319c578edc98ff6bab763d4824b83322be8de50` |
| Candidate Git Tree SHA | `a943fbd055c98619675fb1dbe88a97c78a79bf1c` |
| Main Commit SHA（分支基点 `origin/main`） | `b9f81d82d78829131871ca368b25a4ce304cfa27` |
| 本地 `main`（未触碰） | `19e16e41ddc067efccd96885e3355b4be66ecd4f` |
| 生产文件改动（相对 `b9f81d8`） | 4 个，本次收尾未新增 |
| 测试文件改动（相对 `b9f81d8`） | 4 个已提交 + 本次收尾 2 改 1 增 |
| Full-suite result | 247/247 文件，3038 passed \| 3 skipped，0 failed，exit 0 |
| P01–P04 result | 4/4 PASS（真实提交函数 + 真实归档入口） |
| Browser result | W01–W08 8/8 PASS，`pageErrors:[]`（确定性 fixture） |
| Final acceptance status | `E52_B1_G11_CLOSURE_PASS` / `READY_FOR_E52_B1_G11_FINAL_REVIEW` |

被测代码版本为 `8319c57`（tree `a943fbd0…`）。本次收尾只改测试与验收材料，**不改生产代码**；因此测试运行所对应的生产代码与候选版本完全一致。收尾提交本身只增加测试与文档，其差异可用 `git diff 8319c57..<收尾提交> -- apps/` 验证为仅测试文件。

## 2. 生产文件改动（相对 `b9f81d8`，已提交于 `8319c57`）

```text
M apps/learning-agent/src/learning/question-service.ts
M apps/learning-agent/src/learning/record-store.ts
M apps/learning-agent/src/server/routes/sessions.ts
M apps/learning-agent/src/server/session-archive-store.ts
```

证据：`assets/git/branch-diff.txt`。新增生产行 101 行，无删除生产文件，无构建产物入库（`assets/git/g21-scope.txt`）。

## 3. 测试文件改动

相对 `b9f81d8`，已提交于 `8319c57`：

```text
M apps/learning-agent/src/learning/question-service.test.ts
M apps/learning-agent/src/learning/record-store.test.ts
A apps/learning-agent/src/server.g11-archive-commit.test.ts
A apps/learning-agent/src/server/session-archive-store.test.ts
```

本次收尾（未提交 → 随收尾提交入库）：

```text
M apps/learning-agent/src/server.e48-workbench.test.ts          （F01 归因修复）
M apps/learning-agent/web/src/react/MarkdownArtifact.test.tsx   （F01 归因修复）
A apps/learning-agent/src/server.g11-commit-boundary.test.ts    （F02 P01–P04）
```

## 4. 全量回归

```text
Test Files  247 passed (247)
     Tests  3038 passed | 3 skipped (3041)
  Duration  289.36s
 FULL_SUITE_EXIT=0
```

失败文件/用例：无。3 个跳过均为环境条件性（`static-serve` 文件符号链接 2 + `file-store` win32 权限 1），来源与「3→1」变化解释见 `engineering-validation.md` §7。定向回归 9 文件 / 184 用例 / 0 失败（`assets/targeted-tests/targeted.txt`）。

## 5. P01–P04

| 实验 | 结果 | 关键断言 |
| --- | --- | --- |
| P01 提交先完成 | PASS | 提交边界内归档标志 `[undefined, undefined]`；归档排队；归档后题目仍为合法历史且不可再追加（409） |
| P02 归档先完成（验证题） | PASS | 409 `session_archived`、0 题、记录字节一致、目标与邀请未被修改 |
| P03 提交异常 | PASS | 503，之后归档 200、恢复 200、合法出题 200（队列不死锁） |
| P04 归档先完成（普通题） | PASS | 409、记录字节不变；恢复后出题 200、1 题 |

原始日志：`assets/concurrency/p01-p04-commit-boundary.log`。测试源码：`apps/learning-agent/src/server.g11-commit-boundary.test.ts`。

## 6. 浏览器回归

分类：`ENGINEERING_FUNCTIONAL_VALIDATION`。真实前端构建产物 + 真实后端进程 + 确定性 fixture 模型；W01–W08 全部 PASS，`pageErrors: []`，fixture 调用 5 次。**不构成真实模型教学有效性证据**。详见 `browser-validation.md` 与 `assets/browser/browser-summary.json`。

## 7. 最终验收

`acceptance-matrix.md` 按任务书 T06 的 G01–G25 编号给出 25 项，全部 PASS，其中 G02/G15/G16/G18 等复用前序已提交运行并明确标注来源。判定：

```text
E52_B1_G11_CLOSURE_PASS
READY_FOR_E52_B1_G11_FINAL_REVIEW
```

不自行宣布封存。

## 8. 关于 `docs/e5/E5.2-B1-Final-Review/`

该目录是上一轮 B1 独立审查的产物，在本仓库历史上从未被提交（`git rev-list --all -- docs/e5/E5.2-B1-Final-Review` 为空）。本矩阵的 G02/G15/G16/G18 等行直接引用其中的原始证据；若不入库，审查者无法从分支复核这些引用。因此本轮把它作为**验收材料**原样提交（内容不改写、不重排），使证据可追溯。它不包含生产代码。

## 9. 收尾提交绑定

| 字段 | 值 |
| --- | --- |
| 证据提交（测试 + 全部验收材料） | `3c977a96cc4e9d14d859ece2e0d2396f7e0d11f8` |
| 证据提交 Git Tree | `d2ef22346967c9d51df0b8871438abbfe605c975` |
| 证据提交内容 | 80 文件、8235 插入、11 删除（3 个测试文件 + 2 个文档目录） |

`git diff --name-status 8319c57 3c977a9` 只包含 `apps/**/*.test.ts`、`apps/**/*.test.tsx` 与 `docs/e5/**`，**无生产文件**——因此 §1 的候选 `8319c57` / tree `a943fbd0…` 就是测试运行实际对应的生产代码版本。

本表由紧随其后的一个**仅文档**提交写入（`final-report.md` 与 `engineering-validation.md` 两处）；该文档提交自身不写入自身 SHA，其值用 `git log -1 --format='%H %T'` 读取。

其后还有若干**仅文档**提交（工作树删除说明、`baseline-audit.md` §5 事故更正等），都不改生产代码，因此候选绑定始终是 `8319c57` / tree `a943fbd0…`。分支最终 HEAD 请以 `git rev-parse HEAD` 与 `git rev-parse HEAD^{tree}` 为准，本文件不预填任何尚未产生的 SHA。
