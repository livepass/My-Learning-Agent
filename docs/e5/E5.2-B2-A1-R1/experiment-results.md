# 实验结果

运行：

```powershell
npx tsx docs/e5/E5.2-B2-A1-R1/prototype/run-experiments.mts
```

输出：

```text
cases=41 assertions=57 failed=0
verdict distribution (64 legal vectors): {"misconception_present":16,"correct_understanding":12,"partial_understanding":9,"insufficient_evidence":27}
```

原始产物：

| 文件 | 内容 |
| --- | --- |
| `assets/experiments/R01-R08.json` | 8 个定点用例的完整原始材料 |
| `assets/experiments/a1-defect-reproduction.json` | A1 vs R1 缺陷复现 |
| `assets/experiments/regression-D11-D17.json` | D11–D17 在 R1 规则下的重跑 |
| `assets/experiments/summary.json` | 计数与 `ALL_PASS` |
| `assets/decision-tables/boolean-space.json` | 8 行布尔空间 |
| `assets/decision-tables/exhaustive-judgment-space.json` | 64 行判定空间 |
| `assets/decision-tables/joint-matrix.json` | 普通评分 × 诊断 20 行 |
| `assets/contract-tests/schema-tests.json` | 15 条运行时 schema 用例 |
| `assets/contract-tests/assertions.json` | 57 条断言逐条结果 |

---

## 1. R01–R08（本轮新增）

计划：2 个必要正确组（`g_req_a` / `g_req_b`）、1 个辅助正确组（`g_sup`）、1 个 signature 组（`g_sig`），另有 `m_aux` **不属于任何组**。

| 用例 | 判定向量 | 三个布尔量（sig / req / pos） | verdict | 期望 | 结果 |
| --- | --- | --- | --- | --- | --- |
| R01 | 只有 `m_aux` supported | F / F / **F** | `insufficient_evidence` | `insufficient_evidence` | ok |
| R02 | 只有 `c_req_a` supported | F / F / T | `partial_understanding` | `partial_understanding` | ok |
| R03 | 只有 `m_sig` supported | T / F / F | `misconception_present` | `misconception_present` | ok |
| R04 | `c_req_a` + `c_req_b` + `m_sig` | T / T / T | `misconception_present` | `misconception_present` | ok |
| R05 | `c_req_a` + `c_req_b`，`m_sig` contradicted | F / T / T | `correct_understanding` | `correct_understanding` | ok |
| R06 | `c_req_a` supported，形式 paraphrase | F / F / **F** | `insufficient_evidence` | `insufficient_evidence` | ok |
| R07 | 只有 `c_sup` supported | F / F / T | `partial_understanding` | `partial_understanding` | ok |
| R08 | `c_req_a` contradicted，其余 not_observed | F / F / F | `insufficient_evidence` | `insufficient_evidence` | ok |

`positive_sources` 逐例：

| 用例 | `positive_sources` |
| --- | --- |
| R01 | `[]` |
| R02 | `["c_req_a"]` |
| R03 | `[]` |
| R04 | `["c_req_a","c_req_b"]` |
| R05 | `["c_req_a","c_req_b"]` |
| R06 | `[]` |
| R07 | `["c_sup"]` |
| R08 | `[]` |

**没有任何一行出现 `m_*`。** 另有一条显式断言 `R01-positive-progress-false` 直接检查 R01 的 `positive_progress === false` 且 `positive_sources` 为空。

### 1.1 三对成对用例

这三对是本次修正的核心，单独看每一对都同时固定了边界的两个方向：

| 对 | 差异 | 结论 |
| --- | --- | --- |
| R01 vs R07 | 都是“只有一条非必要指标 supported”；R01 在误区侧且不在组内，R07 在辅助正确组 | 误区侧**不**驱动 partial，正确侧**驱动** |
| R02 vs R05 | 都是“正确侧 qualified supported”；R02 只满足 2 个必要组中的 1 个 | 必要组未全满足 → partial；全满足 → correct |
| R03 vs R04 | R04 多两条必要正确证据 | signature 优先级不被正确证据覆盖 |

### 1.2 为什么 R02 必须用两个必要组

若计划只有一个必要组，R02（只满足它）会直接满足 `all_required_satisfied`，成为 `correct_understanding`，与 R05 无法区分。**“必要证据不完整”这一档只能由多个必要组表达。** 这也反向验证了 `required-evidence-contract.md` §1.2 的组间 AND 关系：单组计划无法表达“缺一部分”。

## 2. A1 缺陷复现

`assets/experiments/a1-defect-reproduction.json`：

| | A1 | R1 |
| --- | --- | --- |
| `positive_progress` | true | false |
| verdict | `partial_understanding` | `insufficient_evidence` |

`defect_confirmed: true`。详细分析见 `defect-reproduction.md`。

## 3. D11–D17 回归

R1 规则下重跑，**所有 verdict 与 A1 完全一致**：

| 用例 | A1 | R1 |
| --- | --- | --- |
| D00 完整正确 | `correct_understanding` | `correct_understanding` |
| D11 明确“不知道” | `insufficient_evidence` | `insufficient_evidence` |
| D12 无关回答 | `insufficient_evidence` | `insufficient_evidence` |
| D13 只有辅助正确证据 | `partial_understanding` | `partial_understanding` |
| D14 正确 + 误区同时存在 | `misconception_present` | `misconception_present` |
| D15 只否认误区 | `insufficient_evidence` | `insufficient_evidence` |

D16（M1/M2 独立身份，5 组交叉）：

| 作答 | 在 M1 计划下 | 在 M2 计划下 |
| --- | --- | --- |
| `exhibits_m1` | `misconception_present` | `insufficient_evidence` |
| `exhibits_m2` | `insufficient_evidence` | `misconception_present` |
| `neither` | `insufficient_evidence` | `insufficient_evidence` |
| `full_correct` | `correct_understanding` | `insufficient_evidence` |
| `m2_correct` | `insufficient_evidence` | `correct_understanding` |

M1/M2 身份由 `createMisconceptionId` 复算一致：
`misc_v2_f98e803ed90c71f912feedfcd351d40d` / `misc_v2_b9f317328f9f5f14163ad140092adb5e`。

D17（引文八种情形）：

| 用例 | verdict | 与 A1 |
| --- | --- | --- |
| D17-1 引文真、语义对 | `correct_understanding` | 一致 |
| D17-2 引文真、语义读反 | `misconception_present` | 一致（**已知能力边界**） |
| D17-3 引文不存在 | `insufficient_evidence` | 一致 |
| D17-4 paraphrase 规避 | `insufficient_evidence` | 一致 |
| D17-5 跨作答引用 | `insufficient_evidence` | 一致 |
| D17-6 只有推断 | `insufficient_evidence` | 一致 |
| D17-7 not_observed 带引文 | `REJECTED` | 一致 |
| D17-8 引文超长 | `insufficient_evidence` | 一致 |

**结论：R1 的修正没有改变任何既有结论。** 它只在“误区侧指标不属于任何组”这一 A1 未覆盖的形态上改变了行为，而该形态正是 D-01。

## 4. 布尔空间与判定空间

### 4.1 布尔空间（8 行）

| signature | all_required | positive | verdict |
| --- | --- | --- | --- |
| F | F | F | `insufficient_evidence` |
| F | F | T | `partial_understanding` |
| F | T | F | `correct_understanding` |
| F | T | T | `correct_understanding` |
| T | F | F | `misconception_present` |
| T | F | T | `misconception_present` |
| T | T | F | `misconception_present` |
| T | T | T | `misconception_present` |

8 行全覆盖，每行唯一 verdict。

### 4.2 判定空间（64 行）

3 指标结构（`c_req` 必要 / `c_sup` 辅助 / `m_sig` signature），每个指标 4 种观察（supported+verbatim / supported+paraphrase / contradicted+verbatim / not_observed），4³ = 64。

| verdict | 计数 |
| --- | --- |
| `misconception_present` | 16 |
| `correct_understanding` | 12 |
| `partial_understanding` | 9 |
| `insufficient_evidence` | 27 |
| **合计** | **64** |

与 A1 的分布完全相同。**没有一行被拒绝，也没有一行产生第二个 verdict。**

### 4.3 两条针对来源的断言

| 断言 | 检查 | 结果 |
| --- | --- | --- |
| `G06-positive-sources-correct-side-only` | 64 行里 `positive_sources` 含 `m_sig` 的行数必须为 0 | 0 行，ok |
| `G06-wrong-side-cannot-partial` | “`m_sig` supported 且两条正确指标都非 supported”的行不得是 `partial_understanding` | 9 行，全部非 partial，ok |

这两条断言是 §3.4 要求的“重跑 64 组合”里**专门针对本次缺陷**的部分。A1 没有这两条。

## 5. 运行时 schema 用例（15 条）

S01–S15 全部按期望被拒绝；`S00-valid-plan` 断言两份基线计划通过。逐条理由见 `runtime-schema-validation.md` §2。

## 6. 断言总表

57 条：

| 组 | 条数 |
| --- | --- |
| R01–R08 | 8 |
| R01 显式来源断言 | 1 |
| D00 / D11–D15 回归 | 6 |
| D16 身份 + 不可互换 | 2 |
| D17 | 8 |
| 非法输入 X-* | 9 |
| 运行时 schema S00–S15 | 16 |
| 布尔空间 / 判定空间 / 来源 | 7 |
| **合计** | **57** |

全部 `ok: true`，`failed = 0`（`assets/contract-tests/assertions.json`）。

## 7. 这些实验不能证明什么

1. **不证明模型能力。** 全部判定是确定性 fixture，不是真实模型输出。
2. **不证明计划语义正确。** 计划结构合法不等于有诊断价值（`runtime-schema-validation.md` §4）。
3. **不证明 R01 的边界在真实数据里常见。** “不属于任何组的误区指标”是否会被模型大量产出，本轮无数据。
4. **不证明 64 行分布有统计意义。** 它只证明互斥与覆盖，不证明各类 verdict 的真实比例。
