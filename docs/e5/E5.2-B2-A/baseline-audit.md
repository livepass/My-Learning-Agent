# 基线审计（E5.2-B2-A）

本文件记录本轮审查开始时的仓库状态、被审查对象的冻结边界，以及本轮允许与禁止的改动范围。所有结论都可用 `assets/git/` 下的原始输出复核。

## 1. 生产基线

| 项 | 值 | 证据 |
| --- | --- | --- |
| 工作分支 | `research/e52-b2-diagnostic-assessment-design` | `assets/git/refs.txt` |
| `origin/main` | `4c21b7e4777951f46935b4df03ce8595f17102de` | `assets/git/refs.txt` |
| `origin/main` tree | `0bf68209cc318d9f5b18ad104b09e68bd5b3e386` | `assets/git/refs.txt` |
| 本轮审查基线（HEAD） | `4c21b7e4777951f46935b4df03ce8595f17102de` | `assets/git/refs.txt` |
| HEAD tree | `0bf68209cc318d9f5b18ad104b09e68bd5b3e386` | `assets/git/refs.txt` |
| 本地 `main` | `19e16e41ddc067efccd96885e3355b4be66ecd4f`（落后于 `origin/main`，本轮未触碰） | `assets/git/refs.txt` |

审查分支从 `origin/main` 的 `4c21b7e` 切出，HEAD 与 `origin/main` 指向同一提交、同一 tree，因此本文件描述的就是当前生产状态，不存在“分支上还有未合并改动”的解释空间。`assets/git/head-log.txt` 与 `assets/git/origin-main-log.txt` 的前五行完全一致，可复核这一点。

本地 `main` 停在 `19e16e4`，本轮没有对它做任何操作，也不以它作为比较基准。

## 2. 上游阶段的结论继承

E5.2-B2-A 的起点是 B1 的收尾状态。本轮不重新审查 B1，只继承其已冻结的契约与已知限制：

| 上游文档 | 本轮继承的结论 |
| --- | --- |
| `docs/e5/E5.2-B1/trusted-teaching-target-contract.md` | 误区目标的权威链：学习者确认的候选 → 服务端从画像写入概念/课程/描述 → 冻结到题目 |
| `docs/e5/E5.2-B1/question-target-freeze.md` | `LearningQuestion.repair_target` 在提交题目时冻结，之后的画像变化不改写它 |
| `docs/e5/E5.2-B1-Final-Review/known-limitations.md` | B1 只保证“题目针对哪条误区”，不保证“答案能否诊断这条误区” |
| `docs/e5/E5.2-B1-G11-Closure/known-limitations.md` | 归档/提交边界的已知限制；与诊断能力无关 |
| `docs/e5/E5.2-B1-G11-Closure/final-report.md` | 收尾状态 `E52_B1_SEALED_WITH_KNOWN_LIMITATIONS`，下一阶段入口 `READY_FOR_E52_B2` |

需要明确一点：历史代码注释与历史文档中出现的 `B2`、`C1`、`C2`、`C4`、`E4.x` 等编号属于旧研发编号，**不能直接等同于当前的 E5.2-B2 阶段**。本轮的 `E5.2-B2-A` 是独立编号，指“诊断契约设计审查”，与代码注释里的 `B2 writer`（指学习记录写入者）不是同一件事。`record-store.ts:1500` 的注释即使用旧含义：

```text
turns"): every B2 writer — `create`, `commitQuestion`, `commitAttempt`,
```

本轮在引用这类注释时只把它当作源码说明，不当作阶段划分依据。

## 3. 本轮改动边界

| 类别 | 允许 | 实际 |
| --- | --- | --- |
| 阅读生产代码 | 允许 | 已读，清单见 §4 |
| 运行隔离实验 | 允许（独立临时目录，不使用真实学习者数据） | 已完成，见 `diagnostic-capability-experiments.md` |
| 新增审查/设计文档 | 允许 | 本目录 |
| 新增独立实验脚本 | 允许 | `scripts/e52-b2a-diagnostic-experiments.mts` |
| 修改生产评分 | 禁止 | 未修改 |
| 修改 B1 冻结的误区目标契约 | 禁止 | 未修改 |
| 修改误区身份解析 | 禁止 | 未修改 |
| 修改学习者状态阈值 | 禁止 | 未修改 |
| 修改掌握度/置信度/稳定性算法 | 禁止 | 未修改 |
| 预实现 B3 正式修复证据 | 禁止 | 未实现 |
| 自动把误区改为 `repairing`/`resolved` | 禁止 | 未实现 |
| 修改推荐策略 | 禁止 | 未修改 |
| 直接修改 `main` | 禁止 | 未修改 |
| 创建或合并 PR | 禁止（未经授权） | 未创建、未合并 |

`git status --short`（`assets/git/status.txt`）在本轮开始与结束时都只显示两项未跟踪内容：

```text
?? docs/e5/E5.2-B2-A/
?? scripts/e52-b2a-diagnostic-experiments.mts
```

即：**Production files changed = 0**。

## 4. 本轮审查的源码清单

生成链：

```text
apps/learning-agent/src/learning/question-generator.ts
apps/learning-agent/src/learning/question-service.ts
apps/learning-agent/src/learning/question-request.ts
apps/learning-agent/src/learning/repair-target.ts
apps/learning-agent/src/learning/contracts.ts
apps/learning-agent/src/learning/record-store.ts
apps/learning-agent/src/server/routes/sessions.ts
apps/learning-agent/src/learning/action-context.ts
apps/learning-agent/src/learning/branch-edit-guard.ts
apps/learning-agent/src/memory/learner/types.ts
```

评分链：

```text
apps/learning-agent/src/learning/scoring.ts
apps/learning-agent/src/learning/contracts.ts
apps/learning-agent/src/learning/answer-service.ts
apps/learning-agent/src/learning/evidence-adapter.ts
apps/learning-agent/src/learning/record-store.ts
apps/learning-agent/src/server/routes/sessions.ts
apps/learning-agent/src/memory/learner/state-engine.ts
apps/learning-agent/src/memory/learner/types.ts
```

前端呈现：

```text
apps/learning-agent/web/src/react/pages/practice/PracticeQuestionCard.tsx
apps/learning-agent/web/src/api/learning.ts
```

审查用的符号定位已导出为可复核的文本，避免文档里的行号只能靠口头声明：

| 文件 | 内容 |
| --- | --- |
| `assets/source-trace/generation-chain.txt` | 题型、rubric 版本、上限、模型可写字段、误区注入块、执行门 |
| `assets/source-trace/scoring-chain.txt` | 评分 Prompt 分区、闭合 schema、服务端重算 result/score、调用上限 |
| `assets/source-trace/evidence-chain.txt` | 启发式置信度、kind 映射、被省略字段、误区联动前置条件、attempt 阶段 |
| `assets/source-trace/exposure-writer-search.txt` | 全仓搜索 `exposures` / `exposure_sequence` 的写入者 |
| `assets/source-trace/hint-surface-search.txt` | 全仓搜索提示的下发面（服务端 / API 客户端 / 练习卡片） |

## 5. 回归基线

本轮未改动生产代码，但为确认审查基线的测试状态可用，执行了针对性测试并把原始输出留在 `assets/git/targeted-tests.txt`：

```text
Test Files  6 passed (6)
     Tests  151 passed (151)
  Duration  26.29s
```

覆盖 `contracts.test.ts`、`scoring.test.ts`、`question-generator.test.ts`、`evidence-adapter.test.ts`、`answer-service.test.ts` 与 `server.e52-b1-verification.test.ts`。这组测试说明：本轮审查所依赖的生成、评分、证据适配与 B1 端到端行为，在基线提交上是通过的。

`npm run build` 的结果单独记录在 `assets/git/build.txt`（见 §7）。本轮的实验脚本放在 `scripts/` 而非 `src/`，原因是 `apps/learning-agent/tsconfig.json` 的 `include` 只有 `src/**/*.ts`、`rootDir` 为 `./src`、且开启 `noUnusedLocals`：放在 `src/` 下会被生产构建收编，放在 `scripts/` 下则永远不进生产产物。

## 6. 与上一轮事故相关的操作约束

`docs/e5/E5.2-B1-G11-Closure/baseline-audit.md` 记录了一次真实事故：在存在目录 junction（`node_modules/my-learning-agent-web` 指向主工作树）的 checkout 上执行 `git worktree remove`，沿 junction 进入主工作树并删除了 `apps/learning-agent`、`apps/showcase`、`data/` 与根 `node_modules` 下的实际内容，`git status --short` 出现 605 条 ` D`。

本轮据此设定操作约束，并在整个过程中遵守：

- 不执行 `git clean -fdx`；
- 不执行未先检查 junction 的目录递归删除；
- 不强制删除 worktree；
- 工作区已有未跟踪文件时不做清理；
- 所有实验数据写入 `mkdtemp` 创建的独立临时目录（`inno-e52b2a-` 前缀），不读写真实学习者目录。

本轮没有创建或删除任何 worktree，也没有执行任何递归删除。

## 7. 构建与测试的如实报告

- 针对性测试：151 passed / 0 failed（`assets/git/targeted-tests.txt`）。
- 全量构建（`npm run build`，后端 `tsc` + 前端 `tsc && vite build`）：**通过**，`✓ built in 49.86s`，退出码 0（`assets/git/build.txt` 末两行）。本轮未改生产代码，构建结果用于确认基线可构建；该结果只说明基线可构建，不说明任何新增机制可用。

## 8. 基线结论

1. 审查对象是 `4c21b7e`，与 `origin/main` 同提交同 tree，不存在“审查了另一个版本”的风险。
2. 本轮对生产代码的改动为 0，符合 `Production files changed = 0` 的硬要求。
3. 上游 B1 的契约与已知限制已继承，本轮不重新裁定 B1 的结论，只在其之上判断“诊断能力”这一新增问题。
4. 所有后续审查结论都能落到具体源码行、具体实验编号或具体文献，不依赖口头断言。
