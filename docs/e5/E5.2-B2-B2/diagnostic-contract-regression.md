# 诊断契约回归

原始数据：`assets/semantic-fixtures/M01-M08.json`、`assets/contract-tests/cross-domain.json`、
`assets/http-tests/dual-track.json`、`diagnostic-derive.test.ts`（51 例）。

## 1. 决策规则未改变

`verdictFromBasis`（`diagnostic-derive.ts:420`）本轮 diff 为空。顺序仍是：

1. `S → misconception_present`
2. `¬S ∧ R ∧ ¬C ∧ ¬U → correct_understanding`
3. `¬S ∧ ¬(R∧¬C∧¬U) ∧ P → partial_understanding`
4. 否则 `insufficient_evidence`

其中 `R = all_required_satisfied`、`P = positive_progress`、
`C = material_conflict`、`U = incomplete_signature_support`。S02 只改了「一条观察是否
合法」，没有改五元布尔的计算或阶梯。

## 2. R1 用例保留

R1 的 F01/F02 契约用例（`diagnostic-derive.test.ts` 原有部分）全部保留并通过；
测试文件从 45 例增至 51 例，只新增 S02 的 7 例（其中 1 例与既有断言合并），没有删除
或改写既有预期。

R1 中有意注入「语义方向与判断相反」的引文（例如把「修改其中一个会影响另一个」标成
支持「互不影响」）作为模型观察错误下的保守保护测试。这些用例**仍然保留**，并登记为
注入型测试，不再被当作真实认知矛盾实验。

## 3. 语义一致样例

M01–M08 全部与预期一致（`semantic-fixture-validation.md`）。每句引文都真实来自该例
作答。M08 是模型读反语义的边界（D17-2），结果按模型观察保守推导。

## 4. 布尔空间

`diagnostic-derive.test.ts` 的决策表用例穷举五元布尔组合；本轮未改其枚举与预期。
S02 的输入是「观察是否被接受」，不是五元布尔，因此不影响互斥性证明。

## 5. 跨领域

三个领域 × 四种结论 12/12 一致（`cross-domain-validation.md`）。同一阶梯在
Python 浅拷贝、条件概率方向、英语时态上得到一致结果。

## 6. 双轨

7 组普通结果 × 诊断结论全部一致，诊断不回写 `result` / `score`
（`end-to-end-validation.md` 第 3 节）。
