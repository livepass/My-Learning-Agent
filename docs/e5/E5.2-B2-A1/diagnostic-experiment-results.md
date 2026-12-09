# 诊断实验 D11–D17 结果（T07）

本文件报告本轮新增实验的结果。**所有作答都是合成文本，所有模型输出都是确定性 fixture。本轮没有任何真实模型结果。**

- 原型：`prototype/diagnostic-core.mts`（纯函数，不进入生产调用链）
- 运行器：`prototype/run-experiments.mts`
- 运行命令：`npx tsx docs/e5/E5.2-B2-A1/prototype/run-experiments.mts`
- 原始产物：`assets/diagnostic-experiments/D11-D17.json`、`assets/diagnostic-experiments/summary.json`
- 决策表：`assets/decision-tables/boolean-space.json`、`exhaustive-judgment-space.json`、`joint-matrix.json`

运行结果：`cases=35 assertions=35 failed=0`。

---

## 0. 这些实验能证明什么、不能证明什么

| 能证明 | 不能证明 |
| --- | --- |
| 决策规则互斥（64 种合法向量各产生唯一 verdict） | 模型能否正确给出这些观察 |
| 非法输入被显式拒绝，不静默降级 | 模型是否会编造引文 |
| 引文校验能拦下“不存在 / 跨作答 / 超长 / paraphrase 伪装” | 引文语义是否支持判定（D17-2 已证明拦不住） |
| 同一知识点两个误区身份不能互换 | 真实模型能否区分它们 |
| 组结构与 verdict 推导的一致性 | 计划语义质量 |

---

## 1. 实验环境与身份

```text
概念：concept_352e7e7feaf0（Python 浅拷贝）
课程：course_2c9efb9f
M1：认为 Python 浅拷贝会递归复制所有嵌套对象
    misc_v2_f98e803ed90c71f912feedfcd351d40d
M2：认为赋值操作会自动创建完全独立的对象副本
    misc_v2_b9f317328f9f5f14163ad140092adb5e
```

两个 id 均由仓库现有算法 `createMisconceptionId(concept_id, description)` 计算，并用真实源码函数交叉验证（`npx tsx` 直接 import `misconception-identity.ts` 复算，结果一致）。**这是同一概念下的两个独立身份，不是两条概念的同一个 id。**

M1 的 id 与 B2-A 的 `record-snapshots/D01.record.json` 里冻结的 `repair_target.misconception_id` 完全相同——说明本轮复用了同一套身份算法，没有另造一套。

---

## 2. D11：明确回答“我不知道”

| 项 | 内容 |
| --- | --- |
| 作答 | `我不知道。` |
| 模型观察 | 全部 5 条指标 `not_observed` |
| 服务端结果 | `insufficient_evidence` |
| 决策路径 | R2 无 signature → R3 必要组不满足 → R4 无正面证据 → R5 |
| 结论 | **正确**。没有产生任何误区判断 |

**要点**：普通评分在 B2-A 的 D09 里把“只给输出”压成了 `partial 0.25`。本轮的诊断侧明确给出 `insufficient_evidence`，两者分离。

---

## 3. D12：完全无关回答

| 项 | 内容 |
| --- | --- |
| 作答 | `我觉得今天的天气不错。` |
| 模型观察 | 全部 `not_observed` |
| 服务端结果 | `insufficient_evidence` |
| 结论 | **正确**。没有把离题回答归因为指定误区 |

**要点**：如果模型误把“无关”读成“否认误区”（`contradicted`），结果仍然是 `insufficient_evidence`（因为 `contradicted` 不计入正面证据）。这是保守设计的第二道保险。

---

## 4. D13：只有辅助正确证据

| 项 | 内容 |
| --- | --- |
| 作答 | `b = copy.copy(a) 之后 b 是一个新的列表对象，和 a 不是同一个列表。` |
| 模型观察 | `c_outer` supported（有引文）；`c_inner`、`c_predict`、`m_recursive`、`m_derive` 均 not_observed |
| 服务端结果 | **`partial_understanding`** |
| 决策路径 | R2 无 signature → R3 `g_inner` 未满足 → R4 有合格正面证据 → partial |
| 结论 | **正确**。只说明外层独立，**没有**得到 `correct_understanding` |

**这是本轮修正“正确理解必要证据不足”的直接证据。** 在上一版规则下，`c_outer` supported 就足以判 `correct_understanding`。

---

## 5. D14：正确与误区证据同时存在

| 项 | 内容 |
| --- | --- |
| 作答 | `b 是一个新的外层列表，但是里面的内层列表也被一起复制了一份，所以改 b 的内层不会影响 a。` |
| 模型观察 | `c_outer` supported；`c_inner` contradicted；`m_recursive` supported；`m_derive` supported |
| 服务端结果 | **`misconception_present`** |
| `satisfied_groups` | 含 `g_outer`（正确证据被保留） |
| 决策路径 | R2 signature 满足 → misconception_present |
| 结论 | **正确**。没有折成 `partial` |

**规范 §4.6 的核心要求在这里被满足**：既没有忽略“外层独立”这个正确认识，也没有把仍然存在的指定误区认定为已纠正。

---

## 6. D15：明确否认误区但证据不完整

| 项 | 内容 |
| --- | --- |
| 作答 | `我知道浅拷贝不是深拷贝，内层对象不会被复制。` |
| 模型观察 | `m_recursive` contradicted；其余全部 not_observed |
| 服务端结果 | **`insufficient_evidence`** |
| 决策路径 | R2 无 signature → R3 必要组全不满足 → R4 无正面证据（contradicted 不计） → R5 |
| 结论 | **正确**。否认误区不等于具备正确理解 |

**这是一个有争议的设计选择**：学习者说“我知道不是深拷贝”，直觉上像是理解了。但契约要求“必要正确理解证据”，而这句话没有说明**为什么**内层不复制。本轮的立场是保守：宁可判证据不足，也不把“声称理解”当作理解。这一点在 `diagnostic-decision-rules.md` §8 列为未验证项。

---

## 7. D16：同一知识点、两个独立误区身份

### 7.1 身份验证

```text
M1 = misc_v2_f98e803ed90c71f912feedfcd351d40d
M2 = misc_v2_b9f317328f9f5f14163ad140092adb5e
M1 ≠ M2，且两者都由 createMisconceptionId(concept_352e7e7feaf0, 各自描述) 复算得出
```

### 7.2 交叉结果

| 作答 | 在 M1 计划下 | 在 M2 计划下 |
| --- | --- | --- |
| 体现 M1（浅拷贝递归复制） | **misconception_present** | insufficient_evidence |
| 体现 M2（赋值创建独立副本） | insufficient_evidence | **misconception_present** |
| 两者都没有 | insufficient_evidence | insufficient_evidence |
| 完整正确（浅拷贝） | correct_understanding | insufficient_evidence |
| M2 的正确理解 | insufficient_evidence | correct_understanding |

### 7.3 结论

**目标不可互换。** 同一条作答只会在它真正对应的那条误区上产生关键证据；在另一条误区的计划下，它什么也不触发。这直接满足 G18。

**注意**：这个结论是**在给定观察下**成立的。它证明的是“当模型给出正确观察时，契约不会把 M1 的作答判成 M2”，**不**证明“模型会给出正确观察”。后者是真实模型验证的事。

---

## 8. D17：引文真实性与资格

| # | 情形 | 结果 | 是否符合预期 |
| --- | --- | --- | --- |
| 1 | 引文存在，语义正确 | `correct_understanding` | 是 |
| 2 | 引文存在，语义读反 | `misconception_present` | **是，但这是能力边界**（见下） |
| 3 | 引文不存在 | `insufficient_evidence`（降级） | 是 |
| 4 | paraphrase 规避 | `insufficient_evidence` | 是 |
| 5 | 跨作答引用 | `insufficient_evidence`（降级） | 是 |
| 6 | 推断无证据 | `insufficient_evidence` | 是 |
| 7 | `not_observed` 带引文 | **拒绝** `NOT_OBSERVED_WITH_QUOTE` | 是 |
| 8 | 引文超长 | `insufficient_evidence`（降级） | 是 |

### 8.1 第 2 种情形必须单独说明

模型把引文“内层列表还是同一个对象”判成“支持误区”。这条引文**确实存在**于作答中，所以子串校验通过；服务端没有任何机制发现它被读反了。

结果是 `misconception_present`——**一个错误的诊断**。

这不是实现 bug，而是规范 §6.5 要求明确声明的能力边界：

> 子串验证只能证明引用来自原文，不能单独证明引用支持某项认知判断。

本实验把这句话变成了一个可复现的用例。**任何声称“引文校验保证了诊断正确”的说法都与这个用例矛盾。**

---

## 9. 非法输入（不得静默降级）

| 用例 | 拒绝码 | 说明 |
| --- | --- | --- |
| `X-plan-invalid-dangling` | `INVALID_PLAN` | 证据组引用不存在的指标 |
| `X-plan-indicator-two-groups` | `INVALID_PLAN` | 同一指标属于两个组 |
| `X-plan-question-mismatch` | `PLAN_QUESTION_MISMATCH` | 计划版本与题目版本不一致 |
| `X-attempt-mismatch` | `ATTEMPT_MISMATCH` | 模型声称在评另一份作答 |
| `X-authoritative-id-mismatch` | `MODEL_MISCONCEPTION_ID` | 计划的误区 id 与服务端权威目标不一致 |
| `X-missing-indicator` | `MISSING_INDICATOR` | 漏判一条指标 |
| `X-duplicate-indicator` | `DUPLICATE_INDICATOR` | 同一指标判两次 |
| `X-unknown-indicator` | `UNKNOWN_INDICATOR` | 判定越界指标 |
| `X-model-verdict-disagrees` | `VERDICT_MISMATCH` | 模型自报 verdict 与服务端推导不一致 |
| `X-historical-no-plan` | 不拒绝，`not_assessed` | 历史题目 |
| `X-empty-answer` | 不拒绝，`insufficient_evidence` | 空作答 |

**没有一个非法输入被静默降级成正常诊断结果。**

---

## 10. 互斥性（G06）

| 检验 | 结果 |
| --- | --- |
| 布尔空间 8 种组合 | 每种恰好一个 verdict |
| 64 种合法判定向量 | 每种恰好一个 verdict，无拒绝 |
| `signature ∧ all_required` 的 4 行 | 全部 `misconception_present` |
| `all_required ∧ ¬signature` 的 12 行 | 全部 `correct_understanding` |
| 非法判定向量（缺失/重复/越界） | 全部拒绝 |

verdict 分布（64 种合法向量）：

```text
misconception_present   16
correct_understanding   12
partial_understanding    9
insufficient_evidence   27
```

详细表格见 `assets/decision-tables/exhaustive-judgment-space.json`。

---

## 11. 与 B2-A 实验的关系

| 项 | B2-A（D01–D10） | A1（D11–D17） |
| --- | --- | --- |
| 驱动方式 | 真实 HTTP 路由 + record store + 评分链 | 独立纯函数原型 |
| 模型 | 确定性 fixture（替换 Provider） | 确定性 fixture（直接构造） |
| 证明对象 | 现有机制的能力边界 | **候选契约的判定规则** |
| 是否触及生产代码 | 是（只读调用） | **否**（不 import 生产模块，除身份算法交叉验证） |

A1 **没有重复** D01–D10。它补的是 B2-A 明确未覆盖的两类（“不知道”与“无关回答”），以及上一版契约无法正确处理的三类（只辅助证据、混合证据、否认但证据不全），加上同一知识点双误区与引文资格。

---

## 12. 未验证的部分

1. **没有真实模型结果。** 模型是否会给出这些观察，本轮完全未知。
2. **只覆盖一个领域（编程）的两个误区。** 概率统计与英语时态只做了契约层面的案例设计（`required-evidence-contract.md` §3–§4），没有跑实验。
3. **D15 的保守选择可能与直觉冲突。** 需要真实样本判断是否可接受。
4. **降级率未知。** 真实模型下“引文近似但不完全匹配”的比例没有测量。
