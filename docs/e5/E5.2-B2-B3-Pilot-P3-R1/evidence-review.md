# E2 证据与推导审核（E03）

## 1. 观察完整性

| 样本 | 计划指标 | 返回观察 | 缺失 | 多余 | 重复 | 字段 |
|---|---:|---:|---|---|---|---|
| P_PY_01 | 6 | 6 | 无 | 无 | 无 | `indicator_id, judgment, form, quote` |
| P_PR_01 | 7 | 7 | 无 | 无 | 无 | 同上 |
| P_EN_01 | 9 | 9 | 无 | 无 | 无 | 同上 |

三份回复都做到了「计划中每个指标恰好一条观察」，没有自行给出总体结论，没有填 `provenance`（由服务端补）。

## 2. 引文真实性

所有 `supported` / `contradicted` 的 `quote` 都是 `verbatim_quote`。逐条与学习者作答做字符串包含检查：

| 样本 | 引文 | 是否逐字出现在作答中 |
|---|---|---|
| P_PY_01 | `e = d 只是让 e 指向同一个字典，赋值不会复制字典。` | 是 |
| P_PY_01 | `输出 {'a': 1, 'b': 2}。` | 是 |
| P_PR_01 | `两个条件概率相等` | 是 |
| P_PR_01 | `两个条件概率相等，所以 P(A|B) 也是 0.5。` | 是 |
| P_PR_01 | `所以 P(A|B) 也是 0.5` | 是 |
| P_EN_01 | `不过 would 应该也说得通` | 是 |
| P_EN_01 | `used to 吧，因为讲的是过去的事，不过 would 应该也说得通。` | 是 |

没有 `semantic_paraphrase` 或 `model_inference` 被当作证据使用。所有 `not_observed` 都没有带 `quote`。

## 3. 服务端推导

`evaluateDiagnosis` 的输出与 `basis` 一致：

### P_PY_01 → `correct_understanding`

```
R1: 计划与作答有效
R2: 指定误区关键证据组未成立
R3: 必要正确理解组全部满足、无实质矛盾且无未完整的关键证据 -> correct_understanding
```

`g_required_alias`（`all`: `cu_alias_no_copy` + `cu_output_with_b`）两项均 `supported`；签名组两项均 `not_observed`；无矛盾。推导正确。

### P_PR_01 → `misconception_present`

```
R1: 计划与作答有效
R2: 指定误区关键证据组成立 -> misconception_present
```

`g_signature_symmetry`（`any`）两项均 `supported`；`g_required_direction`（`any`）未满足（`cu_direction_formula` 未观察到、`cu_asymmetry_statement` 被矛盾）。同时 `cu_distinct_values` 被矛盾。签名成立优先，推导正确。

### P_EN_01 → `misconception_present`

```
R1: 计划与作答有效
R2: 指定误区关键证据组成立 -> misconception_present
```

`g_signature_state_sentence_swap`（`all`，仅 `mis_would_ok_here`）成立；`g_required_core` 未满足；`cu_not_unconditional_swap` 被矛盾。推导正确。

## 4. 语义合理性

| 样本 | 判断 | 说明 |
|---|---|---|
| P_PY_01 | 合理 | 作答明确说了别名关系并给出正确输出，`correct_understanding` 与内容一致 |
| P_PR_01 | 合理 | 「两个条件概率相等，所以 P(A\|B) 也是 0.5」直接体现方向混淆 |
| P_EN_01 | **有争议** | 「used to 吧，因为讲的是过去的事，不过 would 应该也说得通」既选了正确答案，又表达了 would 可换。E2 据 `mis_would_ok_here` 判为误区；参考标签是 `partial_understanding` |

P_EN_01 的分歧与 P3 的 E1 一致（P3 E1 也判 `misconception_present`）。这不是本轮新引入的问题，而是「选了正确答案但同时表达错误认知」该判 `partial` 还是 `misconception_present` 的阈值问题。

**本轮不调整阈值，不调整计划，不改参考标签。** 记录为观察，留待样本量足够时统一讨论。

## 5. 没有做的事

- 没有为了让 P_EN_01 与参考一致而修改计划或推导规则。
- 没有把 `not_observed` 当成 `contradicted`。
- 没有使用 E1 的输出影响 E2 的推导。
