# 指标、引文资格与双轨有效性（S04）

## 1. 指标的金标来源

R1 的 `computeMetrics` 只接收 `expectedIds`，金标来自预测行本身。结果文件缺失时该行不存在，
该类的 `support` 就少了这条，`macro_f1` 因此偏高（实测 0.25 而非 0.667）。

R2 的权威输入是冻结数据集的 `{case_id, gold}`：

```
expected = samples.map(s => ({ case_id: s.case_id, gold: s.gold_diagnosis }))
```

即使结果文件缺失：

- 该条仍计入真实类别的 `support`；
- 计入该类 `false_negative`；
- 计入 `expected_samples` 分母；
- `complete` 为 false。

48 条、每类 12 条、每类 6 条有效且正确、其余缺失的实测结果（`runner.test.ts`）：

```
overall_accuracy     0.5
conditional_accuracy 1.0
valid_output_coverage 0.5
macro_f1             0.6666666666666666
support 合计          48
complete             false
```

## 2. 执行状态区分

每条预期样本都带一个 `outcome`：

```
executed_valid     已执行且输出合法
executed_invalid   已执行但输出非法
plan_unavailable   计划失败，无法评分
outcome_unknown    请求可能已发出但结果未知
not_executed       尚未执行
result_missing     完成标记存在但结果文件缺失
```

`counts` 汇总这六类；`incomplete` 在任一类别缺失或有效数少于预期时为 true；
`complete` 只在「全部预期样本都执行且有效、无重复、无多余」时为 true。

指标脚本另外检查：

- 数据集哈希与 `run.json` 绑定一致；
- `run_id` 与运行目录一致；
- 结果文件路径与 case/arm 对应（文件名即身份）；
- 账本存在并可读。

任何一项不符写入 `binding_issues`，`run_status` 为 `INCOMPLETE`。

## 3. 引文资格接线（§6.4）

R1 的 `raw_quotes[].qualified` 始终为 null：`attachQualification()` 已实现但没接进 E2 评分
路径，指标因此把 `qualification_rate` 报成 0。

R2 在 `runE2` 中：

```
evaluation.outcome.judgments  →  attachQualification(rawQuotes, judgments)
```

`qualified` 三态含义：

| 值 | 含义 |
|---|---|
| `true` | 已通过服务端资格规则 |
| `false` | 明确未通过（含 `not_qualified`） |
| `null` | 没有完成资格判断，或该指标不适用 |

`qualification_rate` 的分母只算「已判定」（true + false），全为 null 时返回 `null` 而不是 0。
E1 没有逐指标资格机制，指标脚本显式写 `qualification_rate: null, not_applicable: true`。

## 4. 实测数值

fixture 主实验（`assets/metrics/fixture-main-c3.json`）：

| 层 | E1 | E2 |
|---|---:|---:|
| 提交引文 | 48 | 82 |
| 空字符串 | 0 | 0 |
| 非字符串 | 0 | 0 |
| 超长（>200） | 0 | 0 |
| 在作答中 | 48 | 82 |
| 来源率 | 1.0 | 1.0 |
| 已判定 | 0 | 82 |
| 通过 | 0 | 82 |
| 未通过 | 0 | 0 |
| 资格率 | null（N/A） | 1.0 |

fixture 的引文是构造的（取作答前 20 字），所以来源率 1.0 是构造结果，不是模型能力证据。

## 5. 双轨有效性（§6.6）

```
ordinary_track_valid   普通评分有效
diagnostic_track_valid 专项 verdict 有效
joint_assessment_valid = 两者都有效
```

E1 与 E2 使用同一函数 `computeTrackValidity` 与同一分母（正式样本数）。E2 的 verdict 需要
可解析的普通候选（生产把两者从同一回复解析），因此 E2 的普通失败会同时移除专项 verdict。
这是耦合限制，指标如实报告，不修改生产机制。

fixture 主实验：

```
E1  ordinary 48 / diagnostic 48 / joint 48  (joint_rate 1.0)
E2  ordinary 48 / diagnostic 48 / joint 48  (joint_rate 1.0)
```

## 6. 正式记录完整性（§6.7）

每个 E2 结果文件现在保存：

```
ordinary_result / ordinary_score / ordinary_error
candidate_result（模型自报的普通结论）
criteria（模型逐项判定）
verdict / error
raw_quotes（含 qualified 与 downgrade_reason）
basis（S/R/P/C/U 推导依据）
judgments（资格化后的逐指标观察）
path（推导路径）
raw_reply（原始模型回复）
prompt_sha256
```

E0/E1 同样保留 `candidate_result`、`criteria`、`raw_reply`。

指标报告另外输出：分领域与分目标正确数、四分类混淆矩阵、普通评分混淆矩阵、A/B/C/D 风险
指标（分子与分母）、E1/E2 配对改善、调用次数、token 与延迟。

## 7. 证据

- `assets/metric-tests/fixture-main-c3-summary.json`
- `assets/quote-tests/summary.json`
- `assets/metrics/fixture-main-c3.json`
- `assets/confusion-matrices/fixture-main-c3-E1.json` / `-E2.json`
- `assets/test-logs/experiment-tests.txt`
