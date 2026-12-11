# 必要证据与辅助证据契约（T03）

本文件回答四个问题：

1. 哪些证据组必须满足，哪些可以替代？
2. 同一指标能否出现在两个相互冲突的组里？
3. 不同题型是否需要不同的证据组？
4. 如何避免把不完整回答误判为错误认知？

以及规范要求的三个跨领域案例。

---

## 1. 候选结构

规范 §4.3 给出的候选结构：

```ts
interface DiagnosticEvidenceGroup {
	group_id: string;
	purpose:
		| "required_correct_understanding"
		| "supporting_correct_understanding"
		| "misconception_signature";
	indicator_ids: string[];
	matching: "any" | "all";
}
```

本轮的结论：**结构保留，但补三条硬约束**，否则它仍然可以被滥用。

### 1.1 三条硬约束

| 约束 | 内容 | 不加会怎样 |
| --- | --- | --- |
| **组目的与指标侧别一致** | `required_*` 与 `supporting_*` 只能引用 correct 侧指标；`misconception_signature` 只能引用 misconception 侧指标 | 一个“必要正确理解组”可以被一条误区指标满足，判定失去意义 |
| **一个指标只属于一个组** | 同一 `indicator_id` 不得出现在两个组里 | 同一指标同时进入相互冲突的组，满足计数出现歧义；这正是规范 §4.7 点名的情形 |
| **至少一个必要组 + 至少一个 signature 组** | `required_correct_understanding` ≥ 1，`misconception_signature` ≥ 1 | 没有必要组就无法定义“完整理解”；没有 signature 组就永远无法判 `misconception_present` |

这三条在原型 `validatePlan` 里都有实现，且都有拒绝用例（`X-plan-invalid-dangling`、`X-plan-indicator-two-groups`）。违反任一条的计划在**冻结前**就被拒绝，不会进入题目。

### 1.2 `matching` 的语义

| 值 | 满足条件 |
| --- | --- |
| `"any"` | 组内至少一条指标是 qualified `supported` |
| `"all"` | 组内**全部**指标都是 qualified `supported` |

`matching` 的作用不是“表达或/且”，而是**表达替代路径**：

- 如果“正确理解”可以由两种说法之一体现，就把它们放在同一组、用 `"any"`。
- 如果“正确理解”必须同时体现两件事，就用两个组，每组 `"any"`（因为两个组是 AND 关系）。

**因此本契约的组间关系恒为 AND**：所有 `required_correct_understanding` 组必须同时满足。这比“组间可 OR”更严格，也更可校验——OR 关系会让“哪些组必须满足”变成一个需要额外解释的组合问题。

---

## 2. 编程案例：Python 浅拷贝递归复制（M1）

### 2.1 误区与指标

```text
M1：认为 Python 浅拷贝会递归复制所有嵌套对象。
```

| 编号 | 类型 | 内容 | 所属组 |
| --- | --- | --- | --- |
| `c_outer` | 必要正确证据 | 说明浅拷贝只创建新的外层容器，a 与 b 是不同外层对象 | `g_outer`（required, any） |
| `c_inner` | 必要正确证据 | 说明内层列表对象仍被两个外层列表共享 | `g_inner`（required, any） |
| `c_predict` | 辅助正确证据 | 正确预测修改 b 的内层元素会同时反映到 a | `g_predict`（supporting, any） |
| `m_recursive` | 误区关键证据 | 明确认为浅拷贝把内层嵌套对象也复制成了独立副本 | `g_signature`（signature, any） |
| `m_derive` | 辅助误区证据 | 基于“内层也独立”的假设推导出修改 b 不影响 a | **不进入任何组** |

### 2.2 逐条回答规范 §5.1 的问题

| 问题 | 回答 | 理由 |
| --- | --- | --- |
| C1 与 C2 是否都必须满足 | **是**，各自成组 | 只解释外层独立，无法区分“理解了浅拷贝”与“只记住了 copy 返回新对象” |
| 是否存在能同时支持 C1/C2 的替代表达 | 有。`matching: "any"` 允许一个组内放多条等价指标（例如“内层还是同一个对象”与“内层列表没有新建”）。**本案例的 C1/C2 本身已经是最小粒度，不再拆** | 拆得过细会让模型漏判 |
| C3 是否可以单独作为正确理解证据 | **不可以** | 预测结果可能靠背结论得到（L07 p.994 的 Tamir 1990：选对≠理由对）。C3 只提供 `positive_progress`，落到 `partial` |
| M1 是否必须有直接表达 | **是** | `m_recursive` 是唯一进入 signature 组的指标；没有它就永远不能判 `misconception_present` |
| M2 是否可能来自其他错误原因 | **是** | “改 b 不影响 a”也可能来自“把赋值当浅拷贝”等其他错误。因此 `m_derive` **不进入 signature 组**，只作为记录在案的观察 |

### 2.3 关键设计：为什么 `m_derive` 不进 signature

如果把“推导出错误结果”也放进 signature，那么任何“答错且结果错”的作答都可能被判 `misconception_present`——这正是规范反复强调要避免的“把所有错误答案归因于冻结误区”。

`m_derive` 仍然被记录，但它的作用只有一个：当 `m_recursive` 也 supported 时，它是**旁证**；单独出现时，它什么也不触发。

### 2.4 这个契约是否过度依赖代码输出题

**不依赖。** 计划里没有任何字段要求“运行代码”或“给出输出”。`c_outer`/`c_inner` 只要求**语义上说明**对象关系；`c_predict` 是“预测”，不是“执行”。因此同一计划可以配在：

- 代码阅读题（给一段代码，问 b 的内层是否受影响）；
- 概念解释题（“请解释 copy.copy 做了什么”）；
- 迁移题（给一个三层嵌套的例子，问哪一层被共享）。

三种题型的**证据组相同，但 `question_kind` 不同**（见 §4）。

---

## 3. 概率统计案例：P(A|B) = P(B|A)

### 3.1 误区与指标

```text
M：认为条件概率对称，P(A|B) 与 P(B|A) 总是相等。
```

| 编号 | 类型 | 内容 | 所属组 |
| --- | --- | --- | --- |
| `p_def` | 必要正确证据 | 说明 P(A\|B) = P(A∩B)/P(B)，分母是条件事件 B 的概率 | `g_def`（required, any） |
| `p_asym` | 必要正确证据 | 说明交换 A、B 时分母改变，因此一般不等 | `g_asym`（required, any） |
| `p_example` | 辅助正确证据 | 举出一个具体的非对称例子（如疾病检测：P(阳性\|患病) ≠ P(患病\|阳性)） | `g_example`（supporting, any） |
| `p_sym` | 误区关键证据 | 明确断言 P(A\|B) = P(B\|A) 对任意 A、B 成立 | `g_signature`（signature, any） |
| `p_swap` | 辅助误区证据 | 在计算中直接把两个条件概率互换而不改变分母 | **不进入任何组** |

### 3.2 五类作答

| 类型 | 作答（合成） | 预期 |
| --- | --- | --- |
| 必要正确证据 | “P(A\|B) 的分母是 P(B)，P(B\|A) 的分母是 P(A)，两个分母不同，所以一般不相等。” | `correct_understanding`（两个必要组都满足） |
| 辅助正确证据 | “比如检测艾滋病，患病者阳性率高，但阳性者患病率不一定高。” | `partial_understanding`（只有 supporting，没有定义与不对称说明） |
| 误区关键证据 | “条件概率是对称的，P(A\|B) 和 P(B\|A) 是一回事。” | `misconception_present` |
| 不足以确定 | “条件概率就是在一个条件下另一个发生的概率。” | `insufficient_evidence`（只是复述定义，没有说明分母，也没有误区） |
| 容易与其他错误混淆 | “P(A\|B) = P(A∩B)/P(A)。” | `insufficient_evidence`（公式写错，但没有断言对称） |

**最后一行是本案例的关键**：它答错了，而且错在分母。但它**没有体现“对称”这条误区**，因此不能判 `misconception_present`。这正是“不把其他错误归因于指定误区”的具体检验。

---

## 4. 英语语法案例：一般过去时与现在完成时可无条件互换

### 4.1 误区与指标

```text
M：认为一般过去时与现在完成时可以无条件互换。
```

| 编号 | 类型 | 内容 | 所属组 |
| --- | --- | --- | --- |
| `e_time` | 必要正确证据 | 说明现在完成时连接过去与现在，不能与确定的过去时间状语连用 | `g_time`（required, any） |
| `e_choice` | 必要正确证据 | 说明两者在“是否与现在有关联”上不同，因此不能无条件互换 | `g_choice`（required, any） |
| `e_example` | 辅助正确证据 | 给出一个正确的对比例句（如 “I have lost my keys” vs “I lost my keys yesterday”） | `g_example`（supporting, any） |
| `e_swap` | 误区关键证据 | 明确断言两者可以随时互换，或认为 “I have seen him yesterday” 正确 | `g_signature`（signature, any） |
| `e_tense` | 辅助误区证据 | 只把现在完成时理解为“过去发生的事”，不提与现在的联系 | **不进入任何组** |

### 4.2 五类作答

| 类型 | 作答（合成） | 预期 |
| --- | --- | --- |
| 必要正确证据 | “现在完成时说的是过去发生、和现在还有关系的事，不能跟 yesterday 这种明确过去时间连用；一般过去时就是过去的事。” | `correct_understanding` |
| 辅助正确证据 | “I have lost my keys 和 I lost my keys yesterday 意思不一样。” | `partial_understanding`（有例句，但没有说明规则） |
| 误区关键证据 | “这两个时态可以随便换，I have seen him yesterday 也是对的。” | `misconception_present` |
| 不足以确定 | “一个是过去时，一个是完成时。” | `insufficient_evidence` |
| 容易与其他错误混淆 | “现在完成时就是过去时的一种，都表示过去。” | `insufficient_evidence`（把完成时归为过去时是另一条错误，没有断言可互换） |

**注意最后一行**：这条错误与目标误区高度相关，但**不是同一条**。“把完成时当成过去时”与“认为两者可互换”在语义上不同：前者是分类错误，后者是等价性错误。契约通过“signature 只认 `e_swap`”把两者分开。

---

## 5. 如何避免把不完整回答误判为错误认知

这是规范 §4.3 的最后一问，也是本轮设计里最容易做错的一处。

### 5.1 三个机制

| 机制 | 作用 |
| --- | --- |
| **必要组与 signature 组分离** | “没提到”只影响必要组，不产生 signature。因此不完整回答最多落到 `partial` 或 `insufficient`，不会变成 `misconception_present` |
| **`not_observed` 不携带引文** | 模型不能把“我觉得他没说”包装成一条带引文的观察 |
| **`contradicted` 不计入正面证据** | 明确否认误区不等于具备正确理解（D15） |

### 5.2 反例：如果只写“任意一个正确指标 supported = 正确理解”

那么下面这条作答会被判 `correct_understanding`：

> “b 是一个新的列表对象。”

它只说明了外层独立（C1），完全没有提内层共享（C2）。在上一版规则下，C1 supported 就足以判正确理解。在本版规则下，`g_inner` 未满足，`all_required_satisfied = false`，`positive_progress = true`，因此判 `partial_understanding`。

这就是 D13 要证明的事。原始结果见 `assets/diagnostic-experiments/D11-D17.json` 的 `D13` 用例。

---

## 6. 不同题型是否需要不同证据组

**需要，但方式是“同一契约、不同实例”，不是“不同契约”。**

| 题型 | 证据组的特点 | 例子 |
| --- | --- | --- |
| `free_recall` | 必要组偏“能否说清机制”；signature 偏“是否明确说出错误说法” | 浅拷贝案例的 M1 计划 |
| `application` | 必要组偏“能否在具体情境中应用”；signature 偏“是否在新情境中重复错误” | 条件概率案例 |
| `transfer` | 必要组偏“能否跨情境迁移”；signature 偏“是否只在原情境正确、迁移后回退” | 英语时态案例的迁移变体 |

**硬约束**：计划携带 `question_kind`，服务端在诊断时比对；不一致直接 `PLAN_QUESTION_MISMATCH`。这防止“用 free_recall 的计划去诊断 transfer 题的作答”——后者需要的是迁移证据，前者没有定义。

**为什么不做成“一个计划覆盖三种题型”**：那会让必要组变成“三种题型任一满足”，从而让 `free_recall` 的背诵式回答满足 `transfer` 的诊断标准。L07 全文 p.999–1000 的“按目的选工具”正是反对这种做法的依据。

---

## 7. 组间关系总结

```text
required_correct_understanding 组 × N   →  必须全部满足（AND）
supporting_correct_understanding 组 × M →  不参与 verdict 条件，只提供 positive_progress
misconception_signature 组 × K          →  任一满足即触发 misconception_present（OR）
```

三者的作用：

| 组类型 | 满足时 | 不满足时 |
| --- | --- | --- |
| required | 推进 `all_required_satisfied` | 阻止 `correct_understanding` |
| supporting | 提供 `positive_progress`（可能落到 partial） | 不影响判定 |
| signature | 直接判 `misconception_present` | 不影响判定 |

**没有“可替代的必要组”。** 如果两条路径都能证明完整理解，它们应该放在**同一个组**里、用 `matching: "any"`，而不是两个可以 OR 的组。这样“必须满足哪些组”永远是一个确定的集合，不需要额外解释。

### 7.1 R1 修正：`positive_progress` 的资格范围

| 项 | 规则 |
| --- | --- |
| 只有正确理解侧计入 | 误区侧指标的 `supported` **一律不计入** `positive_progress` |
| 只有必要或辅助正确组计入 | 不属于任何组、或属于 signature 组的指标不计入 |
| 只有 qualified 计入 | `semantic_paraphrase` / `model_inference`（weak）与降级判定不计入 |
| 只有 `supported` 计入 | `contradicted` 不计入（否认误区 ≠ 具备理解） |

**为什么误区侧不能驱动 partial**：`partial_understanding` 的语义是“学习者已经具备部分正确理解”。一条非关键误区表现被支持，说明的是“误区仍有表现”，不是“理解已经建立”。若让它计入，就会把“只体现误区、没有任何正确理解证据”的作答判成 `partial`——这既高估理解，又让 `misconception_present` 与 `partial_understanding` 的边界依赖“误区指标是否恰好进了 signature 组”。R01 是这条规则的定点检验（见 `diagnostic-decision-rules.md` §3.5）。

**`supporting` 组仍然只影响 `partial` 与 `insufficient` 的分界**，但它的方向被固定为“正确理解侧”。R07（只有辅助正确证据）→ `partial_understanding` 与 R01（只有非关键误区证据）→ `insufficient_evidence` 成对出现，正是这条边界的两个方向。

### 7.2 三条不可让渡的判定约束

1. **`correct_understanding` 要求全部必要组满足。** 任何单个必要指标 supported 都不足以判正确理解（§5.2 的反例）。R05 与 R02 的差异就是“全部满足”与“只满足一个”的差异。
2. **signature 证据优先于正确证据。** 正确证据再多也不能覆盖一条被支持的 signature 组（R04）。理由见 `diagnostic-decision-rules.md` §2.3。
3. **没观察到误区 ≠ 误区已纠正。** `insufficient_evidence` 只表示“这次作答没有提供判断依据”，它不表示误区消失，也不表示理解建立。B2 不据此推进任何状态。

---

## 8. 未验证的部分

1. **指标粒度没有实证依据。** “每条误区 2–4 条必要指标”是经验建议（B2-A `real-model-evaluation-plan.md` §5.2），本轮没有数据支持更细或更粗。
2. **`matching: "all"` 在本轮三个案例里都没有用到。** 保留它是为了表达“必须同时说清两件事”的组内情形，但本轮没有实例。是否真的需要，应由实现阶段决定；如果不用，应删除以免增加无意义的表达力。
3. **`supporting` 组的作用很弱**：它只影响 `partial` 与 `insufficient` 的分界。真实模型下，模型可能把几乎所有内容都标成 supporting，导致 `partial` 泛滥。这一点必须在真实模型验证里单独看。
