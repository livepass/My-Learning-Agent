# 缺陷复现（D-01：`positive_progress` 未限定侧别）

## 1. 复现方法

`prototype/reproduce-a1-defect.mts` **只读导入** A1 的原型（`docs/e5/E5.2-B2-A1/prototype/diagnostic-core.mts`），不修改它；同一份输入分别交给 A1 与 R1 的 `diagnose`，比较结果。

```powershell
npx tsx docs/e5/E5.2-B2-A1-R1/prototype/reproduce-a1-defect.mts
```

产物：`assets/experiments/a1-defect-reproduction.json`。

## 2. 输入

计划结构（`q_r01@v1`，`application`）：

| 指标 | 侧 | 所属组 |
| --- | --- | --- |
| `c_req_a` | correct | `g_req_a`（required, any） |
| `c_req_b` | correct | `g_req_b`（required, any） |
| `c_sup` | correct | `g_sup`（supporting, any） |
| `m_sig` | misconception | `g_sig`（signature, any） |
| `m_aux` | misconception | **不属于任何组** |

作答（合成）：

```text
外层是新对象，内层是同一个对象。
```

模型逐指标判定：

| 指标 | judgment | form | quote |
| --- | --- | --- | --- |
| `c_req_a` | not_observed | not_observed | — |
| `c_req_b` | not_observed | not_observed | — |
| `c_sup` | not_observed | not_observed | — |
| `m_sig` | not_observed | not_observed | — |
| `m_aux` | **supported** | verbatim_quote | `内层是同一个对象` |

`m_aux` 的引文确实出现在作答里，因此它拿到 `provenance: "qualified"`。这不是“引文造假”的情形——它是一条**合格**的误区侧观察。

## 3. 两份实现的结果

| | A1 | R1 |
| --- | --- | --- |
| `signature_satisfied` | false | false |
| `all_required_satisfied` | false | false |
| `positive_progress` | **true** | **false** |
| `positive_sources` | （字段不存在） | `[]` |
| verdict | **`partial_understanding`** | **`insufficient_evidence`** |

决策路径对照：

```text
A1                                              R1
R1: plan present                                R1: plan valid
R2: no misconception signature group satisfied  R2: no misconception signature group satisfied
R3: required groups incomplete                  R3: required groups incomplete
R4: qualified positive evidence exists          R5: no qualified correct-side positive evidence
    -> partial_understanding                        -> insufficient_evidence
```

## 4. 结论

1. **缺陷成立**：同一份输入、同一份计划、同一条合格引文，A1 判 `partial_understanding`，R1 判 `insufficient_evidence`。
2. **缺陷原因**：A1 的 `positive_progress` 只检查 `judgment === "supported" && provenance === "qualified"`，不检查 `side`，也不检查该指标属于哪种组。`m_aux` 是误区侧、且不在任何组里，仍然把它置为 true。
3. **为什么 A1 的 64 行判定表没发现**：那张表的三个指标都恰好属于一个组，`m_sig` supported 时 signature 组同时满足，verdict 在第 2 级就被截走，永远走不到第 4 级。缺陷需要一个“不属于任何组的误区指标”才能暴露。
4. **这是语义错误，不是边界争议**：`partial_understanding` 的契约含义是“学习者已经具备部分正确理解”。本用例里没有任何一条正确理解证据，只有一条误区表现。判 `partial` 既高估理解，也把“仍有误区表现”写成了“部分进步”。

## 5. 复现脚本本身的性质

- 不调用任何 Provider；
- 不读取真实学习者数据；
- 不修改 A1 的任何文件（只 `import`）；
- 脚本退出码非 0 表示“缺陷未被复现”，用于防止修复后脚本静默失效。
