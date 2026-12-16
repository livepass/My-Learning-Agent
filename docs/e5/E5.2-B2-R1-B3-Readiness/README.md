# E5.2-B2-R1 · B3 接入前离线验证

> 基线 commit `c86b350`。真实模型调用 **0 次**。生产代码零改动。

## 一条命令

```
node_modules/.bin/tsx scripts/e52-b3-readiness/run-all.ts
node_modules/.bin/tsx scripts/e52-b3-readiness/audit.ts
node_modules/.bin/tsx scripts/e52-b3-readiness/risk-replay.ts
npx vitest run --config vitest.b3-readiness.config.ts
```

依次生成：`assets/scenario-results.json`、`policy-metrics.json`、`linked-counterfactual.json`、`b2-audit.json`、`failure-review.json`、`indicator-audit.json`、`risk-replay.json`。

## 交付物

| 文件 | 内容 |
|---|---|
| `system-and-source-review.md` | 调用链、状态写入路径、OATutor / pyBKT / Oppia 源码审查与映射 |
| `b2-failure-review.md` | 正式实验复算、12 条失败归因、计划与 325 条观察语义审核 |
| `counterfactual-results.md` | D00–D05 离线反事实 |
| `b3-architecture-and-policy.md` | 三方案比较、资格契约、迁移矩阵、H03/H04 |
| `scenario-results.md` | 35 场景 × 5 策略、风险回放、指标 |
| `final-decision.md` | 问题分级、四项接入资格、下一步最小任务 |

## 代码

`scripts/e52-b3-readiness/`：`types.ts`、`qualify.ts`、`machine.ts`、`scenarios.ts`、`linked-counterfactual.ts`、`metrics.ts`、`audit.ts`、`risk-replay.ts`、`run-all.ts`、`__tests__/readiness.test.ts`。

## 结论

- 架构：**方案 B**（同一学习事件内独立专项摘要）。
- 策略：**P2 + `cycle`**；P3 不可生产（无迁移源）。
- 资格：证据记录与进入 `repairing` = READY_WITH_RESTRICTIONS；自动 `resolved` 与自动复现 = BLOCKED。
