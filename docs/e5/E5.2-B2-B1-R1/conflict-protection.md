# 矛盾保护与不完整关键证据

原始数据：`assets/contract-tests/F01-verdicts.json`、
`assets/decision-tables/{boolean-space-r1,reachable-combinations}.json`。

## 1. 三类情况

| 情况 | 服务端表现 |
|---|---|
| 合理替代表达或未选择某种正确解法 | 该指标 `not_observed`；不产生任何保护标记 |
| 明确否认关键正确理解 | 必要 `any` 组内 `contradicted` → `material_conflict` → 不判正确理解 |
| 误区关键组未完全成立，但已有合格支持成员 | `incomplete_signature_support` → 不判正确理解 |

第三行是本轮 F01 新增的边界。它与前两行**互不替代**：

- 它不是语义矛盾。服务端没有判断「这两句话互相矛盾」，只判断「关键组里有合格支持
  成员、但组本身未满足」。
- 它不是「误区成立」。`signature_satisfied` 仍为 false，不会输出
  `misconception_present`。

## 2. F01-01…F01-12

| 编号 | 场景 | 结论 | 依据 |
|---|---|---|---|
| F01-01 | 全部必要组满足，无反向证据 | `correct_understanding` | `incomplete_signature_support=false` |
| F01-02 | 全部必要组满足，关键组部分合格支持 | `partial_understanding` | `incomplete_signature_groups=["g_sig"]` |
| F01-03 | 全部必要组满足，关键组完全成立 | `misconception_present` | `signature_satisfied=true` |
| F01-04 | 必要组不完整，有正确侧合格证据 | `partial_understanding` | `all_required_satisfied=false` |
| F01-05 | 只有不完整关键证据，无正向证据 | `insufficient_evidence` | `positive_progress=false` |
| F01-06 | 只有 weak 反向证据 | `correct_understanding` | weak 不计入保护 |
| F01-07 | 普通非关键误区指标成立 | `correct_understanding` | 不在 signature 组 |
| F01-08 | 同一必要 any 组内支持 + 否定 | `partial_understanding` | `material_conflict=true` |
| F01-09 | 一种合法替代解法，另一种未观察 | `correct_understanding` | 未使用 ≠ 否认 |
| F01-10 | 实质矛盾 + 完整关键组 | `misconception_present` | R2 优先 |
| F01-11 | 只有非关键误区证据 | `insufficient_evidence` | 无正向证据、无保护 |
| F01-12 | 关键组引文不来自当前作答 | `correct_understanding` | 降级为 `not_observed`，不触发保护 |

12/12 与预期一致（`F01-verdicts.json` 的 `pass` 全为 true）。

## 3. 保护只作用于 R3

布尔空间 32 组合（`assets/decision-tables/boolean-space-r1.json`）：

- `incomplete_signature_support=true` 只在 `all_required_satisfied=true` 时改变结论
  （`correct_understanding` → `partial_understanding`）；
- 当 `all_required_satisfied=false` 时，它不改变任何结论；
- `signature_satisfied=true` 时，它被 R2 短路，不改变结论。

## 4. 可达组合

布尔空间的 32 个形状是**互斥性证明**，不是「系统正确性证明」。用真实计划穷举
1024 个逐指标向量（`assets/decision-tables/reachable-combinations.json`）：

- 可达形状 12 个，未达形状 20 个；
- 每个可达形状只映射到一个 verdict；
- 未达形状全部是「R3 条件与 R4 条件同时不成立」或「signature 成立却无正向证据」等
  逻辑上不可能由本计划产生的组合。

因此：**判定函数互斥 ≠ 整个系统正确**。本轮的证据是两层——布尔穷举证明阶梯互斥，
可达穷举证明真实计划只能落在其中 12 个形状上。

## 5. 已知过度保守

`incomplete_signature_support` 会把一部分「其实已经理解、只是没有说全」的作答从
`correct_understanding` 降为 `partial_understanding`。

- 这是设计取舍：宁可让学习者多看到一次「部分理解」，也不在存在合格反向证据时
  宣称「支持正确理解」。
- 只有当 signature 组 `matching=all` 时才可能出现这种情形；单指标 `any` 组要么成立、
  要么没有合格支持成员。
- 真实模型能否正确区分「替代表达」「关键认知矛盾」「普通错误」，仍待 B2-B3 的
  真实模型验证。本轮不宣称服务端能理解自然语言语义冲突。
