# 工程验证（轻量回归）

## 1. 策略（§15）

本轮原则上不修改生产代码，因此不重复执行全部生产测试与浏览器验收。上一轮 B2-B3 的
生产测试与浏览器证据保持有效。本轮必须执行：新增实验脚本测试、受影响的既有实验测试、
诊断计划/评分/确定性推导定向测试、实验脚本 TypeScript 检查、`git diff --check`、
生产目录差异核查。

## 2. 新增实验脚本测试

专用配置 `vitest.b2b3.config.ts`（node 环境，`include: scripts/b2b3/__tests__/**/*.test.ts`）。
生产配置的 include 不含 `scripts/`，因此单列。

```
npx vitest run --config vitest.b2b3.config.ts
```

结果（`assets/test-logs/b2b3-tests.txt`）：

```
9 test files passed
101 tests passed
```

| 文件 | 用例 | 覆盖 |
|---|---:|---|
| `authorization.test.ts` | 24 | A01–A13、阶段零哈希、文件加载 |
| `ledger.test.ts` | 10 | 预算、失败计费、未知计费、重启、共享目录、故障连续计数 |
| `plan-freeze.test.ts` | 14 | P01–P12、白名单哨兵、运行目录 |
| `recovery.test.ts` | 5 | 故障 8–12（中断、哈希变化、预算耗尽、缺结果、原始输出变化） |
| `metrics.test.ts` | 12 | T01–T12 |
| `quotes.test.ts` | 8 | 原始引文、空串、类型、超长、资格附加 |
| `dataset-validation.test.ts` | 8 | 数据集结构与覆盖 |
| `arms.test.ts` | 12 | 12 类模拟故障，含结构非法与语义质量区分 |
| `args.test.ts` | 8 | provider/stage 白名单、`--limit` 覆盖 |

分领域日志：`assets/authorization/gate-tests.txt`、`assets/budget-tests/ledger-tests.txt`、
`assets/plan-freeze/tests.txt`、`assets/metric-tests/unit.txt`、`assets/quote-tests/unit.txt`。

## 3. 受影响的既有实验测试

`scripts/e52-b2b3-experiment.mts` 与 `scripts/e52-b2b3-metrics.mts` 被重写。它们没有
独立的旧测试文件（B2-B3 的验证靠实际运行），因此“受影响的既有实验测试”由本轮新增的
`arms.test.ts` 与 `metrics.test.ts` 直接覆盖：两个模块的纯逻辑已迁出到 `scripts/b2b3/`，
可以对同一输入断言输出。

## 4. 定向生产测试

```
npx vitest run apps/learning-agent/src/learning/diagnostic-plan.test.ts \
  apps/learning-agent/src/learning/diagnostic-derive.test.ts \
  apps/learning-agent/src/learning/contracts.test.ts \
  apps/learning-agent/src/learning/scoring.test.ts
```

结果（`assets/test-logs/targeted-learning.txt`）：

```
4 test files passed
142 tests passed
```

## 5. TypeScript

`apps/learning-agent/tsconfig.json` 只包含 `src/**/*.ts`，`npm run build` 不检查
`scripts/`。因此新增 `scripts/b2b3/tsconfig.json`（`noEmit`、`noUnusedLocals`、
`types: ["node"]`，include `./**/*.ts` 与 `../e52-b2b3-experiment.mts`）。

```
node_modules/.bin/tsc --noEmit -p scripts/b2b3/tsconfig.json
```

结果：退出码 0，无输出（`assets/test-logs/typecheck.txt`）。

## 6. 生产构建

```
npm run build
```

结果：成功（`assets/test-logs/build.txt`，末尾 `✓ built in 22.98s`）。

## 7. 空白检查

```
git diff --check
```

结果：退出码 0。只有 Git 的 LF→CRLF 提示，不是空白错误
（`assets/test-logs/git-diff-check.txt`）。

## 8. 生产目录差异

```
git diff --name-only 0c65bc7 -- apps electron packages
git status --porcelain -- apps electron packages
```

两条命令均无输出：生产目录相对 B2-B3 交付提交 `0c65bc7` 零改动，也没有新增未跟踪文件
（`assets/test-logs/production-diff.txt`）。

逐文件核对 §15 列出的十个文件：

| 文件 | 相对 0c65bc7 的改动 |
|---|---|
| `learning/diagnostic-plan.ts` | 无 |
| `learning/diagnostic-derive.ts` | 无 |
| `learning/contracts.ts` | 无 |
| `learning/scoring.ts` | 无 |
| `learning/answer-service.ts` | 无 |
| `learning/record-store.ts` | 无 |
| `learning/repair-target.ts` | 无 |
| `memory/learner/misconception-identity.ts` | 无 |
| `learning/evidence-adapter.ts` | 无 |
| `memory/learner/state-engine.ts` | 无 |

## 9. 实验文件改动

| 文件 | 状态 |
|---|---|
| `scripts/e52-b2b3-experiment.mts` | 修改（+500 / −558 行） |
| `scripts/e52-b2b3-metrics.mts` | 修改 |
| `scripts/b2b3/*.ts` | 新增 13 个模块 + 9 个测试文件 |
| `scripts/e52-b2b3-r1-dataset.mts` | 新增 |
| `scripts/e52-b2b3-r1-annotations.mts` | 新增 |
| `scripts/e52-b2b3-r1-pilot.mts` | 新增 |
| `scripts/e52-b2b3-r1-semantic-isolation.mts` | 新增 |
| `scripts/e52-b2b3-r1-evidence.mts` | 新增 |
| `vitest.b2b3.config.ts` | 新增 |

## 10. 证据目录里的两轮 fixture 运行

`assets/runs/`、`assets/metrics/`、`assets/confusion-matrices/`、`assets/call-ledger/` 下同时
存在 `smoke-fixture` 与 `smoke-fixture-c2` 两份运行：

- `smoke-fixture` 是本轮较早一次运行，数据集为 candidate-1（四类各 12 条）；
- `smoke-fixture-c2` 是 candidate-2 定稿后的运行，**所有文档引用的是这一份**。

两份都保留，不做覆盖；以 `smoke-fixture-c2` 为准。

## 11. 未执行

- 全量生产测试（3183 项）未重跑：本轮生产代码零改动，按 §15 不要求。
- 浏览器验收未重跑：理由同上，上一轮 B2-B3 证据保留。
- 真实模型运行未执行：未获授权（`REAL_MODEL_CALLS_ZERO`）。
