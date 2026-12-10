# E5.2-B2-B1-R1 基线审计

## 1. 分支与提交

| 项 | 值 |
|---|---|
| 分支 | `feat/e52-b2-diagnostic-assessment` |
| 父提交（本轮起点） | `c5f4e9cfa2cb1d0cf36de01adad7577f2586ad87`（E5.2-B2-B1 交付提交） |
| 远程 `origin/main` | `4c21b7e4777951f46935b4df03ce8595f17102de` |
| 本地 `main` | `19e16e41ddc067efccd96885e3355b4be66ecd4f` |
| 研究契约提交 | `deab34e47c9562058413dd8be03d76f2324b4507` |

原始输出：`assets/git/baseline.txt`。

## 2. 与任务书基准的差异（如实登记）

任务书登记远程 main 为 `4c21b7e`，本地 `main` 指向 `19e16e4`。核实结果：

- `19e16e4` 是 `origin/main`（`4c21b7e`）的**祖先**；
- `origin/main` 是本分支的**祖先**（`git rev-list --left-right --count origin/main...HEAD` → `0 11`）；
- 差异全部来自 main 上合入的文档与画像提交，以及本分支自身的 B2-B1 实现。

因此本轮以 `c5f4e9c` 为父提交继续，未 rebase、未修改 main、未建 PR。

## 3. 本轮改动范围

修改（8 个生产文件）：

```
apps/learning-agent/src/memory/learner/types.ts
apps/learning-agent/src/learning/diagnostic-derive.ts
apps/learning-agent/src/learning/contracts.ts
apps/learning-agent/src/learning/scoring.ts
apps/learning-agent/src/learning/question-generator.ts
apps/learning-agent/src/learning/question-service.ts
apps/learning-agent/src/learning/answer-service.ts
apps/learning-agent/src/learning/record-store.ts
```

`diagnostic-plan.ts` 未被修改（只被 `contracts.ts` 引用）。

新增测试：

```
apps/learning-agent/src/learning/diagnostic-persistence.test.ts
apps/learning-agent/src/server.e52-b2b1r1-http.test.ts
```

修改测试：

```
apps/learning-agent/src/learning/diagnostic-derive.test.ts      (+F01/F02 契约用例，布尔空间 16→32)
apps/learning-agent/src/learning/diagnostic-assessment.test.ts  (+F01-02/F01-03/F01-09/F02 服务链路用例)
```

## 4. 未触碰

- `repair-target.ts`、`misconception-identity.ts`、`evidence-adapter.ts`、`state-engine.ts`：`assets/git/baseline.txt` 的 forbidden 段为空。
- B1 权威语义、普通 rubric 评分、掌握度/置信度/稳定性、误区状态机、推荐、B3 证据资格。
- 没有新增 Provider 调用；一次生成 + 一次评分不变。
- 没有改 main，没有创建或合并 PR，没有 force push。
