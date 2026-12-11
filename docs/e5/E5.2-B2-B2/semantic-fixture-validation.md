# 语义一致的确定性样例 M01–M08

原始数据：`assets/semantic-fixtures/M01-M08.json`。计划见
`scripts/e52-b2b2-experiments.mts` 的 `PLAN_ASSIGN`。

## 1. 与上一轮 fixture 的关系

R1 的 F01-02 等用例把「认为赋值会创建独立副本」这条误区指标，用
「修改其中一个会影响另一个」这句**反向语义**的引文判成 `supported`。那是有意的
注入型测试（模型观察错误下的保守保护），不能当作真实认知矛盾实验。

本轮保留 R1 全部测试与原始证据，并新增 M01–M08：每句引文都真实来自该样例的作答，
且语义方向与判断一致。冻结的决策规则未改变。

## 2. M01–M08

| 编号 | 作答特征 | 观察 | 预期 | 实际 |
|---|---|---|---|---|
| M01 | 完整正确理解，无反向证据 | 两个必要组 + 辅助组均 supported | `correct_understanding` | 一致 |
| M02 | 完整体现目标误区 | 两条 signature 均 supported | `misconception_present` | 一致 |
| M03 | 只体现部分正确理解 | 只满足 `g_alias`，无反向证据 | `partial_understanding` | 一致 |
| M04 | 与目标认知无关 | 全部 not_observed | `insufficient_evidence` | 一致 |
| M05 | 正确理解与完整误区证据并存 | 正确组 supported + 两条 signature supported | `misconception_present` | 一致 |
| M06 | 正确理解与部分关键反向证据并存 | 正确组 supported + 一条 signature supported | `partial_understanding` | 一致 |
| M07 | 合理替代表达，无明确否认 | 用 `id(a) == id(b)` 表达别名 | `correct_understanding` | 一致 |
| M08 | 模型把真实引文语义方向判反 | 真实引文被标成支持误区 | `partial_understanding` | 一致（D17-2） |

## 3. M08 的能力边界

M08 的引文「修改其中一个会影响另一个」真实存在，但模型把它标成支持「互不影响」。
服务端只验证：

- 引文是当前作答的子串（§6.5）；
- 结构与身份合法。

它无法发现语义方向错误，因此按模型观察保守推导出 `partial_understanding`。
这正是 D17-2 登记的限制，本轮不要求服务端解决自然语言语义理解。

## 4. 为什么 M03 是 partial

`PLAN_ASSIGN` 有两个必要组（`g_alias`、`g_effect`）。M03 只满足 `g_alias`，
`g_effect` 未成立，存在正确侧合格证据且无反向证据 → R4 → `partial_understanding`。
若两个必要组都满足、辅助组缺失，R3 仍会判 `correct_understanding`（M07 即此形状），
这是冻结规则，本轮不改。
