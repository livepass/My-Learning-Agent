# E5.2-B2-B1 决策表

## 1. 输入量

判定只依赖四个布尔量与两个审计列表：

| 量 | 定义 | 来源 |
|---|---|---|
| `signature_satisfied` | 任一 `misconception_signature` 组满足 | `deriveDiagnosis` |
| `all_required_satisfied` | 全部 `required_correct_understanding` 组满足 | 同上 |
| `material_conflict` | 某个**已满足**的必要组内同时存在合格 `supported` 与合格 `contradicted` | §6.4 新增 |
| `positive_progress` | 存在正确侧、合格、`supported`、且属于必要/辅助正确组的指标 | §6.3 |
| `satisfied_groups` / `unsatisfied_required_groups` | 审计 | 同上 |
| `positive_sources` / `conflict_groups` | 审计 | 同上 |

`groupSatisfied`：`any` 组任一成员合格 `supported` 即满足；`all` 组要求全部成员合格 `supported`。
`all` 组若含合格 `contradicted` 本就不满足，因此 `material_conflict` 只可能出现在 `any` 组。

## 2. 判定阶梯（互斥）

```
R2: signature_satisfied                                  → misconception_present
R3: ¬signature ∧ all_required ∧ ¬material_conflict       → correct_understanding
R4: ¬signature ∧ ¬(all_required ∧ ¬material_conflict)
              ∧ positive_progress                        → partial_understanding
R5: 其余                                                  → insufficient_evidence
```

## 3. 完整布尔空间（16 组合）

原始数据：`assets/decision-tables/boolean-space.json`。脚本按
`verdictFromBasis` 真实执行，不是手写表格。

| signature | all_required | material_conflict | positive | verdict |
|---|---|---|---|---|
| F | F | F | F | insufficient_evidence |
| F | F | F | T | partial_understanding |
| F | F | T | F | insufficient_evidence |
| F | F | T | T | partial_understanding |
| F | T | F | F | correct_understanding |
| F | T | F | T | correct_understanding |
| F | T | T | F | insufficient_evidence |
| F | T | T | T | partial_understanding |
| T | F | F | F | misconception_present |
| T | F | F | T | misconception_present |
| T | F | T | F | misconception_present |
| T | F | T | T | misconception_present |
| T | T | F | F | misconception_present |
| T | T | F | T | misconception_present |
| T | T | T | F | misconception_present |
| T | T | T | T | misconception_present |

计数：`misconception_present 8 / insufficient_evidence 3 / partial_understanding 3 /
correct_understanding 2`，合计 16，每个组合恰好一个结论。

## 4. 互斥性论证

1. R2 与 R3/R4/R5 互斥：后三级都要求 `¬signature_satisfied`。
2. R3 与 R4 互斥：R4 显式取 R3 条件的否定（`¬(all_required ∧ ¬material_conflict)`）。
3. R4 与 R5 互斥：R5 是前三级的补集。
4. 因此任意合法输入命中且仅命中一级。

## 5. 场景对照（C01–C12，全部通过）

| 编号 | 场景 | 期望 | 实际 |
|---|---|---|---|
| C01 | 仅 signature 成立 | misconception_present | 一致 |
| C02 | 全部必要组满足、无矛盾 | correct_understanding | 一致 |
| C03 | 必要组不完整、有正确侧合格证据 | partial_understanding | 一致 |
| C04 | 全部 not_observed | insufficient_evidence | 一致 |
| C05 | signature 与全部正确证据并存 | misconception_present | 一致 |
| C06 | 仅辅助正确证据 | partial_understanding | 一致 |
| C07 | 同一 `any` 必要组内支持+否定 | partial_understanding（矛盾保护） | 一致 |
| C08 | 矛盾 + signature | misconception_present | 一致 |
| C09 | 弱证据否定 + 合格支持 | correct_understanding（弱证据不算矛盾） | 一致 |
| C10 | 仅误区侧 `supported` | insufficient_evidence | 一致 |
| C11 | 正确侧 `contradicted` | insufficient_evidence | 一致 |
| C12 | `any` 组由一条合格证据满足 | correct_understanding | 一致 |

## 6. 与 R1 决策表的差异

R1（`docs/e5/E5.2-B2-A1-R1/decision-tables.md`）没有 `material_conflict` 维度。
本轮只增加该维度，R1 的 R01–R08 固定场景在 `diagnostic-derive.test.ts` 中逐条
保持通过，未修改其期望值。
