# 基线审计（G11 收尾）

本文件记录收尾验证开始时仓库与历史的实际状态，以及被收尾对象（G11 修复）相对 B1 审查候选的改动边界。所有结论均可用 `assets/git/` 下的原始输出复核。

## 1. 仓库与引用

| 项 | 值 | 证据 |
| --- | --- | --- |
| 分支 | `fix/e52-b1-g11-session-archive-commit` | `assets/git/refs.txt` |
| 候选提交（HEAD） | `8319c578edc98ff6bab763d4824b83322be8de50` | `assets/git/refs.txt` |
| 候选 Git Tree | `a943fbd055c98619675fb1dbe88a97c78a79bf1c` | `assets/git/refs.txt` |
| `origin/fix/e52-b1-g11-session-archive-commit` | `8319c578edc98ff6bab763d4824b83322be8de50`（与本地 HEAD 相同） | `assets/git/origin-fix.txt` |
| `origin/main` | `b9f81d82d78829131871ca368b25a4ce304cfa27` | `assets/git/origin-main.txt` |
| 本地 `main` | `19e16e41ddc067efccd96885e3355b4be66ecd4f`（落后于 `origin/main`，本地 main 未被本轮触碰） | `assets/git/refs.txt`、`assets/git/status.txt` |
| 本地 main 与候选的 merge-base | `19e16e4…`（即本地 main 自身） | `assets/git/refs.txt` |
| 分支基点 | `b9f81d8`（`origin/main`） | `assets/git/branch-diff.txt` |

说明：本地 `main` 引用停在 `19e16e4`，而 `origin/main` 已是 `b9f81d8`（PR #32 合并 B1-Final）。本轮所有比较均以**分支基点 `b9f81d8`** 为准，不使用落后的本地 `main` 作为基准；本地 `main` 未被修改或移动。

## 2. 分支上的提交

```text
8319c57 fix(learning): refuse async question commits to archived sessions
b9f81d8 Merge pull request #32 from livepass/feat/e52-b1-trusted-misconception-target   ← 基点
```

`8319c57` 是本分支唯一的修复提交（`assets/git/log.txt`）。其 tree 为 `a943fbd0…`。

## 3. 被收尾对象相对审查候选的差异

B1 独立审查（`docs/e5/E5.2-B1-Final-Review/`）的候选是 `c6cf744`。`c6cf744^{tree} == b9f81d8^{tree} == 53f723e…`，且 `b9f81d8` 是 `c6cf744` 的 merge 结果，因此 `c6cf744..HEAD` 与 `b9f81d8..HEAD` 的改动集合相同。

`git diff --name-status b9f81d8..8319c57`（`assets/git/branch-diff.txt`）：

生产代码（4 个文件）：

```text
M apps/learning-agent/src/learning/question-service.ts
M apps/learning-agent/src/learning/record-store.ts
M apps/learning-agent/src/server/routes/sessions.ts
M apps/learning-agent/src/server/session-archive-store.ts
```

测试（4 个文件）：

```text
M apps/learning-agent/src/learning/question-service.test.ts
M apps/learning-agent/src/learning/record-store.test.ts
A apps/learning-agent/src/server.g11-archive-commit.test.ts
A apps/learning-agent/src/server/session-archive-store.test.ts
```

文档：`docs/e5/E5.2-B1-G11/` 共 19 个文件（修复说明与原始证据）。

- 无删除生产文件；
- 无构建产物入库（`web/dist` 在 `.gitignore` 中，`assets/build/build.txt` 仅为日志）；
- 生产改动共 101 行新增（`assets/git/g21-scope.txt` 中的 `grep -c` 结果）。

## 4. 未提交的工作区内容

本轮开始时的工作区（`assets/git/status.txt`）：

```text
 M apps/learning-agent/src/server.e48-workbench.test.ts
 M apps/learning-agent/web/src/react/MarkdownArtifact.test.tsx
?? apps/learning-agent/src/server.g11-commit-boundary.test.ts
?? docs/e5/E5.2-B1-Final-Review/
?? docs/e5/E5.2-B1-G11-Closure/
```

- 两个 `M` 是 F01 的测试侧归因修复（见 `regression-failure-attribution.md`），不涉及生产代码；
- `server.g11-commit-boundary.test.ts` 是 F02 的 P01–P04 真实竞争测试；
- 两个未跟踪目录分别是 B1 独立审查（上一轮产出）与本次收尾证据。
- `docs/e5/E5.2-B1-Final-Review/` 在本仓库历史上从未被提交（`git rev-list --all -- docs/e5/E5.2-B1-Final-Review` 为空）；本轮不改写其内容，是否提交由用户决定（见 `final-report.md`）。

## 5. 基线工作树

`D:/wo/code/g11-baseline-b9f81d8` 是挂在 `b9f81d8`（detached）的临时 worktree，用于在**未应用 G11 修复**的代码上复跑两个失败用例（F01 归因）。该工作树干净，未参与构建与提交；F01 归因完成后用 `git worktree remove` 删除（删除前 `git status --short` 为空）。

**删除时发生并已恢复的事故（如实登记）：** 该 worktree 的 `node_modules/my-learning-agent-web` 是指向主工作树的目录 junction，Windows 上的 `git worktree remove` 沿 junction 进入了主 checkout，删除了 `apps/learning-agent`、`apps/showcase`、`data/` 与根 `node_modules` 下的实际内容（删除后 `git status --short` 出现 605 条 ` D`）。恢复方式与验证：

- `git restore --source=HEAD --worktree -- apps/learning-agent` 恢复 605 个文件（exit 0）；
- 之后 68 条内容相同但 stat 过期的假 `.M` 用 `git add -u -- apps/learning-agent` 刷新索引消除；
- `git diff --quiet` exit 0、`git diff-files -p` 为空、`status --porcelain=v2` 显示 blob SHA 与 HEAD 相同 —— 即恢复后的跟踪内容与 HEAD **逐字节一致**；
- 根 `node_modules` 用 `npm install --no-audit --no-fund` 重装（exit 0，246 个 bin，vitest 3.2.4 / typescript 5.9.3 / vite 6.4.2），并复跑 P01–P04、`server.e48-workbench`、`MarkdownArtifact`、`record-store`、`question-service`、`session-archive-store` 共 6 文件 143 用例 0 失败，确认工具链仍能复现本目录记录的结果。

该事故**未改动任何提交历史**，也未影响 `8319c57` / `3c977a9` 的 tree；但 `git worktree remove` 在本仓库（存在 junction）上不安全，后续应改用 `git worktree remove --force` 前先检查 junction，或直接删除目录后 `git worktree prune`。

## 6. 历史证据边界

- 原 G11 目录 `docs/e5/E5.2-B1-G11/` 已随 `8319c57` 提交，**本轮不改写其中任何历史日志**；`acceptance.md` 中当时的全量结果（2 failed | 3029 passed | 1 skipped）保持原样，作为历史记录。
- 本收尾目录中的新结论只引用历史文件，不替换它们。
