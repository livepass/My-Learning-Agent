# 基线审计

## 1. 分支与提交

| 项 | 值 | 核实方式 |
|---|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` | `git remote -v` |
| 分支 | `feat/e52-b2-diagnostic-assessment` | `git rev-parse --abbrev-ref HEAD` |
| 本轮父提交（R1 记录提交） | `b517524f280aca88084dedafbd11756e37610dc8` | `git rev-parse HEAD`（本轮开始时） |
| R1 实际交付提交 | `cda2ce0f4476e4aecf15453b4352a67614773e93` | 任务书所记，`git cat-file -t` = commit |
| 上一轮 B2-B3 交付 | `0c65bc730bc903f362ec2eb4f322ef0a58790684` | `git cat-file -t` = commit |
| 远程 main（本轮实测） | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb` | `git rev-parse origin/main` |
| 任务书所记远程 main | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb` | 与实测一致 |

执行前重新核实：`origin/main` 仍是 `f68f29a`（PR #34 合入 B2-B3 后的合并提交），本轮未修改
main、未创建 PR、未自动合并。当前 `HEAD` 是 `origin/main` 的祖先。

## 2. 生产代码

**零改动。** `git diff --name-only 0c65bc7 -- apps electron packages` 与
`git status --porcelain -- apps electron packages` 均无输出。

§9 列出的十个生产文件逐一核对（相对 `0c65bc7`）：

```
diagnostic-plan.ts  diagnostic-derive.ts  contracts.ts  scoring.ts  answer-service.ts
record-store.ts     repair-target.ts      misconception-identity.ts
evidence-adapter.ts state-engine.ts
```

全部无 diff。原始输出：`assets/test-logs/production-diff.txt`。

## 3. 本轮改动范围

| 文件 | 状态 | 说明 |
|---|---|---|
| `scripts/b2b3/runner.ts` | 新增 | 唯一实验入口实现：门禁、锁、账本、计划、恢复、评分 |
| `scripts/b2b3/lock.ts` | 新增 | 单机排他锁（原子独占创建，不按时间抢占） |
| `scripts/b2b3/tasks.ts` | 新增 | 逻辑任务状态机与原子写 |
| `scripts/b2b3/source-manifest.ts` | 新增 | 源码清单哈希与脏树检测 |
| `scripts/b2b3/stages.ts` | 新增 | 已实现阶段路由 |
| `scripts/e52-b2b3-experiment.mts` | 重写为薄 CLI | 只解析参数并调用 runner |
| `scripts/e52-b2b3-metrics.mts` | 重写 | 全量金标、运行完整性、双轨有效性、账本与 token |
| `scripts/b2b3/authorization.ts` | 修改 | 授权身份、运行目录、源码清单、标注完整性、成本限制 |
| `scripts/b2b3/ledger.ts` | 修改 | `summarizeBudget`、按任务查询 |
| `scripts/b2b3/run-state.ts` | 修改 | 绑定拆分（先绑定身份，再绑计划） |
| `scripts/b2b3/metrics.ts` | 修改 | 金标权威、执行计数、`complete`、双轨有效性 |
| `scripts/b2b3/quotes.ts` | 修改 | 资格率分母只算已判定项；null 不等于 0 |
| `scripts/b2b3/arms.ts` | 修改 | E2 接入 `attachQualification`；保留推导依据 |
| `scripts/e52-b2b3-r2-dataset.mts` | 新增 | candidate-3 生成（D07–D09） |
| `scripts/e52-b2b3-r2-annotations.mts` | 新增 | candidate-3 盲审包 |
| `scripts/b2b3/__tests__/integration.test.ts` | 新增 | I01–I18 |
| `scripts/b2b3/__tests__/runner.test.ts` | 新增 | 锁、任务、清单、预算、双轨、引文、阶段 |
| `scripts/b2b3/__tests__/mock-provider.ts` | 新增 | 本地模拟 Provider（记录真实收到的请求） |

R1 的 `scripts/b2b3/reproduce.ts`、`verify-fixes.ts` 只做了类型夹具适配，逻辑未改。

## 4. 复用的生产函数（未复制实现）

| 函数 | 来源 |
|---|---|
| `buildScoringPrompt` / `parseAssessmentCandidate` | `learning/scoring.ts` |
| `validateAssessmentCandidate` | `learning/contracts.ts` |
| `assembleDiagnosticPlan` / `validateDiagnosticPlan` | `learning/diagnostic-plan.ts` |
| `evaluateDiagnosis` / `qualifyDiagnosticJudgments` | `learning/diagnostic-derive.ts` |

## 5. 复现 R1 缺陷的方式

用 `git worktree add --detach <临时目录> cda2ce0` 建立只读检出，在该检出里运行 R1 代码，
再用 `git worktree remove`（不带 `-f`）移除。没有手工递归删除任何目录。

原始输出：`assets/defect-reproduction/R1-defects.txt`。
