# E5.2-B2-B3-R1 基线审计

## 1. 分支与提交

| 项 | 值 | 核实方式 |
|---|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` | `git remote -v` |
| 分支 | `feat/e52-b2-diagnostic-assessment` | `git rev-parse --abbrev-ref HEAD` |
| 本轮父提交（B2-B3 交付） | `0c65bc730bc903f362ec2eb4f322ef0a58790684` | `git rev-parse HEAD`（本轮开始时） |
| 父提交 tree | `75435ccf520a1da705ce90e62adaf0d23e4e21be` | `git rev-parse HEAD^{tree}` |
| B2-B3 实验源码提交 | `9452e0e659a5741eb637574a164e90c9722c7c9a` | `git cat-file -t` = commit |
| B2-B3 实验源码 tree | `416c2120bd7c5ea56e338095db9ceac37d53504c` | `git cat-file -t` = tree |
| B2-B2 已测生产源码 | `abc5249f0b8d90e76e5ff78629958fe66cecee58` | tree `dd1da56515a37c5ee31465f0eb01224d6c9a6892` |
| 远程 main（本轮实测） | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb` | `git rev-parse origin/main` |
| 任务书所记远程 main | `4c21b7e4777951f46935b4df03ce8595f17102de` | `git cat-file -t` = commit，但已不是 main 顶端 |

原始输出：`assets/git/baseline.txt`。

### 1.1 远程 main 与任务书不一致（如实记录）

任务书要求记录远程 main 为 `4c21b7e4777951f46935b4df03ce8595f17102de`。本轮实测
`origin/main` 为 `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb`，其提交信息为
`Merge pull request #34 from livepass/feat/e52-b2-diagnostic-assessment`。

原因：B2-B3 交付提交 `0c65bc7` 已经通过 PR #34 合入 main。`4c21b7e` 是上一次合并
（PR #33）的提交，仍是合法提交，但不再是 main 顶端。

当前 `HEAD` 是 `origin/main` 的祖先（`git merge-base --is-ancestor HEAD origin/main` 返回 0），
因此本轮从 `0c65bc7` 继续追加提交不会与 main 分叉。**未修改 main，未创建 PR，未自动合并。**

## 2. 本轮改动范围

**生产代码：零改动。**

```
git diff --stat 0c65bc7 -- apps/learning-agent/src apps/learning-agent/web/src electron
（输出为空）
```

任务书 §15 列出的十个生产文件逐一核对，均未修改：

```
diagnostic-plan.ts        diagnostic-derive.ts     contracts.ts
scoring.ts                answer-service.ts        record-store.ts
repair-target.ts          misconception-identity.ts
evidence-adapter.ts       state-engine.ts
```

原始输出：`assets/test-logs/production-diff.txt`（0 行）。

新增与修改的全部文件：

```
scripts/b2b3/                     新增：实验支撑模块与测试
scripts/e52-b2b3-experiment.mts   重写：授权门禁、账本、计划冻结、恢复
scripts/e52-b2b3-metrics.mts      重写：全样本指标
scripts/e52-b2b3-r1-dataset.mts   新增：candidate-2 生成
scripts/e52-b2b3-r1-annotations.mts 新增：盲审包
scripts/e52-b2b3-r1-pilot.mts     新增：独立预运行集
scripts/e52-b2b3-r1-semantic-isolation.mts 新增：M1/M2 语义隔离（真实 HTTP）
scripts/e52-b2b3-r1-evidence.mts  新增：运行证据提取
vitest.b2b3.config.ts              新增：scripts/ 下的测试配置
docs/e5/E5.2-B2-B3-R1/            新增：本轮交付目录
```

`docs/e5/E5.2-B2-B3/` 只读未改：candidate-1 数据集、原始阶段零证据、旧指标全部保留。

## 3. 复用的生产函数（未复制实现）

| 函数 | 来源 | 用途 |
|---|---|---|
| `buildScoringPrompt` | `learning/scoring.ts` | E0 与 E2 的评分 Prompt |
| `parseAssessmentCandidate` | `learning/scoring.ts` | E0/E2 解析（关闭字段集） |
| `validateAssessmentCandidate` | `learning/contracts.ts` | E0/E1/E2 共用的普通评分校验 |
| `assembleDiagnosticPlan` / `validateDiagnosticPlan` | `learning/diagnostic-plan.ts` | 计划装配与结构验证 |
| `evaluateDiagnosis` | `learning/diagnostic-derive.ts` | 引文资格 + 诊断推导 |

实验脚本不重新实现以上任一逻辑；`scripts/b2b3/arms.ts` 只是把调用顺序固定下来，
便于对畸形输出做单元测试。

## 4. 测试基线

| 项 | 值 |
|---|---|
| 生产测试配置 | `vitest.config.ts`（node + web 两个 project） |
| 实验测试配置 | `vitest.b2b3.config.ts`，include `scripts/b2b3/__tests__/**/*.test.ts` |
| 实验测试结果 | 9 个文件 / 101 个用例全部通过（`assets/test-logs/b2b3-tests.txt`） |
| 定向生产测试 | `diagnostic-plan` / `diagnostic-derive` / `contracts` / `scoring` 共 142 例通过（`assets/test-logs/targeted-learning.txt`） |
| 构建 | `npm run build` 成功（`assets/test-logs/build.txt`） |
| `git diff --check` | 无空白错误（`assets/test-logs/git-diff-check.txt`） |

本轮不重复执行 3183 项生产测试与完整浏览器验收：生产代码零改动，按 §15 的轻量回归
策略执行，范围与理由记录在 `engineering-validation.md`。
