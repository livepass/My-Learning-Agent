# 正向证据资格修正

本文件定义 `positive_progress` 的**唯一**合法来源，并说明为什么把误区侧排除在外。

原型：`prototype/diagnostic-core.mts` 的 `derive()`。

---

## 1. 冻结定义

```text
positive_progress = true
  当且仅当存在至少一条判定满足以下全部五个条件：

  1. side === "correct_understanding"
  2. judgment === "supported"
  3. provenance === "qualified"            （即 verbatim_quote 且引文校验通过）
  4. 该指标属于某个 required_correct_understanding 组
     或某个 supporting_correct_understanding 组
  5. 该指标所属的组是合法的（validatePlan 已保证一个指标只属于一个组）
```

五条缺一不可。实现：

```ts
const positiveSources: string[] = [];
for (const item of qualified) {
	if (item.side !== "correct_understanding") continue;
	if (item.judgment !== "supported") continue;
	if (item.provenance !== "qualified") continue;
	const purpose = purposeOf.get(item.indicator_id);
	if (purpose !== "required_correct_understanding" &&
	    purpose !== "supporting_correct_understanding") continue;
	positiveSources.push(item.indicator_id);
}
// positive_progress = positiveSources.length > 0
```

`positiveSources` 同时写入 `basis.positive_sources`，作为可审计字段。

## 2. 逐条理由

### 2.1 为什么必须限定 `side === "correct_understanding"`

`partial_understanding` 的契约含义是“学习者已经具备**部分正确理解**”（`diagnostic-contract-final.md` §2.1）。误区侧 `supported` 说明的是“误区仍有表现”，它与“理解是否建立”方向相反。把它计入，等于用反证当正证。

D-01 的复现（`defect-reproduction.md`）就是这个错误的完整形态：一份**没有任何正确理解证据**的作答被判 `partial_understanding`。

### 2.2 为什么必须限定组目的

计划里允许存在**不属于任何组**的误区指标（B2-A1 的 `m_derive` 就是例子）。这类指标的作用是“记录在案的观察”，不是“判定输入”。如果它还能驱动 `partial`，那么“是否进组”这个设计就失效了：模型只要多报几条不相关的误区指标，就能把 `insufficient_evidence` 抬成 `partial_understanding`。

同理，属于 `misconception_signature` 组的指标也不能驱动 `partial`——它驱动的是第 2 级 `misconception_present`，那是更强、更早的结论。

### 2.3 为什么必须限定 `provenance === "qualified"`

`semantic_paraphrase` 与 `model_inference` 是 weak（`evidence-provenance-contract.md` §2）。它们的共同点是**服务端无法验证**：没有可核对的原文，模型说什么就是什么。让它们驱动 `partial` 会让“证据资格”这个机制对第 4 级完全失效。

R06 是定点检验：一条必要正确指标以 `semantic_paraphrase` 形式 supported，最终仍是 `insufficient_evidence`。

### 2.4 为什么必须限定 `judgment === "supported"`

`contradicted` 不计入。理由与 A1 一致：明确否认误区不等于具备正确理解（D15）。R08 是定点检验：必要正确指标 contradicted，其余 not_observed → `insufficient_evidence`。

## 3. 三条判定路径的完整来源表

| verdict | 由什么触发 | 允许的来源 |
| --- | --- | --- |
| `misconception_present` | `signature_satisfied` | 仅 `misconception_signature` 组的 qualified `supported` |
| `correct_understanding` | `all_required_satisfied`（且无 signature） | 仅 `required_correct_understanding` 组的 qualified `supported` |
| `partial_understanding` | `positive_progress`（且无 signature、必要组未全满足） | 仅正确理解侧的 qualified `supported`，来自 required 或 supporting 组 |
| `insufficient_evidence` | 其余 | 无来源 |

**注意 `correct_understanding` 与 `partial_understanding` 的来源集合是包含关系**：前者要求 required 组**全部**满足，后者只要求**至少一条**正确侧合格证据。这与 A1 的定义一致，R1 没有改变这层关系，只把 `partial` 的来源从“任意侧”收紧到“正确侧”。

## 4. 与签名证据的优先级

`positive_progress` 为 true **不能**覆盖 signature。R04：`c_req_a` + `c_req_b` + `m_sig` 全部 supported → `misconception_present`，不是 `correct_understanding`，也不是 `partial_understanding`。

理由（沿用 A1，`diagnostic-decision-rules.md` §2.3）：学习者可能得出正确结论，但解释里仍明确体现指定误区。把这种情况折成 `partial` 等于把“仍然存在的指定误区”平均掉。

## 5. 不做什么

1. **不引入权重。** 所有 qualified 正确侧 `supported` 等价，`positive_progress` 是布尔量，不是分数。
2. **不区分“关键辅助证据”与“边缘辅助证据”。** 没有数据支持这种区分；引入权重会变成未经校准的数字。
3. **不让 `positive_sources` 影响 verdict。** 它只是审计字段，verdict 仍只由三个布尔量决定。
4. **不改变 `supporting` 组的定义。** 它仍然“不参与 verdict 条件，只提供 positive_progress”，只是现在方向被固定为正确侧。
