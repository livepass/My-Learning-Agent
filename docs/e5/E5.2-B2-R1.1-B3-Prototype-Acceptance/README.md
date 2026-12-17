# E5.2-B2-R1.1 · B3 离线原型可信性验收

> 基线 `8bfcc70`（origin/main，含 R1）。真实模型调用 **0 次**。生产代码零改动。
> R1 的历史结论保留在 `docs/e5/E5.2-B2-R1-B3-Readiness/`，**不覆盖**；其中被本轮修正的部分以本文档与 `corrections.md` 为准。
>
> **R1.1-F 收尾**：四个折叠缺陷 D1–D4、结构属性测试、D02 充分性重算、精简语义审计、四能力结论与 B3-P1 草案。见 [fold-closure.md](fold-closure.md)、[final-decision.md](final-decision.md)、[semantic-audit.md](semantic-audit.md)、[b3-p1-implementation-plan.md](b3-p1-implementation-plan.md)。本目录只追加与更正，历史段落不删除。

## 一条命令

```
node_modules/.bin/tsx scripts/e52-b3-readiness/run-all.ts
node_modules/.bin/tsx scripts/e52-b3-readiness/d02-full.ts
node_modules/.bin/tsx scripts/e52-b3-readiness/risk-replay.ts
npx vitest run --config vitest.b3-readiness.config.ts
```

输出目录可用 `--out <dir>` 覆盖；默认写入本目录的 `assets/`，**不再写回 R1**。

## 本轮修正

| 编号 | 问题 | 修正 | 证据 |
|---|---|---|---|
| P0-01 | D02 只跑了 2 个 Q_EN 案例，D05 只回归 D01 | `d02-full.ts` 对 47 条有效诊断跑三臂 | 43→42→41，与任务书一致 |
| P0-02 | 状态可带初值传入（resolved 无历史）、跨身份累计、不同版本算两题、看答案变 repairing | 折叠纯函数 + 四元身份过滤 + `item_key` + `exposure` 类 | `machine.ts`、`qualify.ts` |
| P0-03 | 无 seq、无去重、顺序依赖 | 按 `seq` 排序，`event_id` 去重，`attempt_id` 只认最小 seq | 测试 §ordering |
| P0-04 | 14 个场景无约束；I30 两次 attempt 同一学习者 | 35 个场景各至少 1 条机器可检约束；I30 用不同学习者 | `scenario-results.json` |
| P0-05 | P0-linked 是手写模拟 | 一律调用生产 `applyEvidenceToLinkedMisconception` | `linked-counterfactual.ts` |
| P1-02 | `reset` 与 `cycle` 行为相同 | 合并为 `cycle`，保留 `cumulative` 作不安全对照 | `machine.ts` |
| P2-01 | 峰值写成 218,896 | 应为 **224,150**（`call_00154` 在途占用） | 见 `corrections.md` |

## 交付

| 文件 | 内容 |
|---|---|
| `corrections.md` | 逐条复核结论、与 R1 的差异、P2-01 数据更正 |
| `b3-prototype.md` | 折叠设计、资格契约、迁移表、item_key、cycle 合并 |
| `scenario-and-risk-results.md` | 35 场景矩阵、风险回放、策略指标、真实/合成区分 |
| `assets/d02-full.json` | 逐样本三臂 + 签名充分性 + 3 条候选规则 |
| `assets/scenario-results.json` | 35 场景 × 4 策略 |
| `assets/policy-metrics.json` | 指标、字段覆盖、P3 不可产生 |
| `assets/linked-counterfactual.json` | 生产函数 8 组 + 手动状态 + 兄弟误区 |
| `assets/risk-replay.json` | J01/J01b/J02/J03 |
| `fold-closure.md` | R1.1-F：D1–D4 前后对比、结构属性（10,500 次）、前缀/重放的语义 |
| `semantic-audit.md` | R1.1-F：决策关键记录的精简语义审计 |
| `assets/semantic-audit.json` | 逐条 `semantic_support` 与一句话理由 |
| `final-decision.md` | R1.1-F：四能力结论与生产前置条件 |
| `b3-p1-implementation-plan.md` | R1.1-F：B3-P1 生产实现草案 |
