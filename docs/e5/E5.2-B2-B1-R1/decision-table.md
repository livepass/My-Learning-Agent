# 诊断决策表

原始数据：`assets/decision-tables/boolean-space-r1.json`、
`assets/decision-tables/reachable-combinations.json`。

## 1. 五个布尔量

| 量 | 含义 | 来源 |
|---|---|---|
| S | `signature_satisfied` | 任一 signature 组满足 |
| R | `all_required_satisfied` | 全部 required 组满足 |
| P | `positive_progress` | 正确侧、正确组、qualified supported |
| C | `material_conflict` | 已满足的 required 组内存在 qualified contradicted |
| U | `incomplete_signature_support` | signature 组未满足但存在 qualified supported |

## 2. 阶梯

```
S                                   → misconception_present
¬S ∧ R ∧ ¬C ∧ ¬U                    → correct_understanding
¬S ∧ ¬(R ∧ ¬C ∧ ¬U) ∧ P             → partial_understanding
其余                                 → insufficient_evidence
```

## 3. 32 组合

| verdict | 组合数 |
|---|---|
| `misconception_present` | 16 |
| `partial_understanding` | 7 |
| `correct_understanding` | 2 |
| `insufficient_evidence` | 7 |

`correct_understanding` 只有 2 个组合：

| 组合 | 可达 | 说明 |
|---|---|---|
| `¬S ∧ R ∧ P ∧ ¬C ∧ ¬U` | 是 | 唯一的实际路径 |
| `¬S ∧ R ∧ ¬P ∧ ¬C ∧ ¬U` | 否 | 阶梯里仍落 `correct_understanding`（R3 不要求 P），但真实计划不可能产生：R 成立意味着必要组内有 qualified supported，那本身就构成正向证据 |

这正是「布尔互斥 ≠ 系统正确」的例证：函数层面允许的形状，不代表真实计划能走到。

## 4. 可达性

1024 个逐指标向量（5 个指标、4 种观察）映射到 12 个可达形状：

| 形状（S,R,P,C,U） | 向量数 | verdict |
|---|---|---|
| F,F,F,F,F | 243 | insufficient_evidence |
| F,F,F,F,T | 162 | insufficient_evidence |
| F,F,T,F,F | 81 | partial_understanding |
| F,F,T,F,T | 54 | partial_understanding |
| F,T,T,F,F | 180 | correct_understanding |
| F,T,T,F,T | 120 | partial_understanding |
| F,T,T,T,F | 72 | partial_understanding |
| F,T,T,T,T | 48 | partial_understanding |
| T,F,F,F,F | 27 | misconception_present |
| T,F,T,F,F | 9 | misconception_present |
| T,T,T,F,F | 20 | misconception_present |
| T,T,T,T,F | 8 | misconception_present |

未达形状 20 个，例如 `F,T,F,F,F`（必要组全满足却没有任何正向证据）与
`T,*,*,*,T`（signature 成立时 U 不可能为真——组既满足又「未满足」是矛盾）。

## 5. 为什么两层都要

- 布尔穷举证明的是**阶梯函数互斥**：给定任意五个布尔量，只有一个结论。
- 可达穷举证明的是**真实计划只能产生其中 12 个形状**，并且每个形状只映射到一个结论。

只做第一层会漏掉「某个形状在真实计划里根本不可能出现」或「某个形状对应多个结论」；
只做第二层则无法覆盖未来的计划形状。两层结果都保存在 `assets/decision-tables/`。
