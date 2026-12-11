# 基线审计

## 1. 分支与提交

| 项 | 值 |
|---|---|
| 分支 | `feat/e52-b2-diagnostic-assessment` |
| 本轮父提交 | `f8228848b1868b015f14c8bc5c2c571706733579`（E5.2-B2-B1-R1 复核提交） |
| 父提交 tree | `e9a4554abfe897924c37aa93ae46ad61b4adb843` |
| B2-B1 候选 | `c5f4e9cfa2cb1d0cf36de01adad7577f2586ad87` |
| 远程 `origin/main` | `4c21b7e4777951f46935b4df03ce8595f17102de` |
| 研究契约 | `deab34e47c9562058413dd8be03d76f2324b4507` |

原始输出：`assets/git/baseline.txt`。

`git rev-list --left-right --count origin/main...HEAD` → `0 13`：`origin/main` 是本分支
祖先，本分支领先 13 个提交。未 rebase、未改 main、未建 PR、未 force push。

## 2. 修改的生产文件（3 个）

```
apps/learning-agent/src/learning/answer-service.ts   S01 单一评分快照
apps/learning-agent/src/learning/contracts.ts        sameQuestionSnapshot
apps/learning-agent/src/learning/diagnostic-derive.ts S02 quote 字段存在性
```

`git diff --stat`：4 个文件（含测试）166 行新增、23 行删除。

## 3. 测试文件

| 文件 | 状态 | 用例 |
|---|---|---|
| `diagnostic-derive.test.ts` | 修改 | 45 → 51（+S02 7 例，其中 1 例并入既有 describe） |
| `diagnostic-snapshot.test.ts` | 新增 | 11 |
| `diagnostic-recovery.test.ts` | 新增 | 16（含并发 2 例） |
| `server.e52-b2b2-e2e.test.ts` | 新增 | 6 |

## 4. 未触碰

- 禁止文件：`repair-target.ts`、`misconception-identity.ts`、`evidence-adapter.ts`、
  `state-engine.ts` — `git status --porcelain` 为空（`assets/git/baseline.txt` 的
  forbidden 段为空）。
- B1 四套件文件未改动：`server.e52-b1-verification.test.ts`、
  `e52-b1f-specialized.test.ts`、`e52-b1f-repro.test.ts`、
  `server.g11-commit-boundary.test.ts`、`e52-b1-targets.test.ts`。
- 未改 main、未建 PR、未实现 B3、未运行 E0/E1/E2、未新增 Provider 调用。

## 5. 脚本（不作为生产代码）

`scripts/e52-b2b2-reproduce.mts`（缺陷复现）、`scripts/e52-b2b2-experiments.mts`
（确定性实验）、`scripts/e52-b2b2-evidence.mts`（端到端/恢复/并发/画像证据）、
`docs/e5/E5.2-B2-B2/assets/browser/run.mjs`（浏览器验收）。
