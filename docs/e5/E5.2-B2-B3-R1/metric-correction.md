# 指标修正

## 1. 旧公式的问题（F05）

```
accuracy = correct / classified
```

`classified` 是“模型给出了合法标签的样本数”。模型输出越差、无效输出越多，分母越小，
准确率反而越高。48 条里只有 24 条有效且全对时，旧公式报告 1.0。

## 2. 新口径（§7）

正式分母固定为数据集样本数（`expected_samples`）。

```
overall_accuracy      = correct / expected_samples
conditional_accuracy  = correct / valid_outputs
valid_output_coverage = valid_outputs / expected_samples
```

三者同时报告，缺一不可：只报 conditional 会掩盖覆盖率，只报 overall 会掩盖“模型根本没
输出”与“模型输出错了”的区别。

Macro-F1：

- 以 4 个标签各自为类；
- 每类的 `support` = 该类的金标签样本数，**包含无效输出**；
- 无效或缺失输出计入该类 `false_negative`；
- 缺失的结果文件不跳过，按“未命中”计入。

混淆矩阵为 4×5：四个金标签 × （四个预测标签 + invalid）。

## 3. 手算校验（T03）

48 条，每类 12 条，其中 6 条有效且正确、6 条无效：

| 指标 | 期望值 |
|---|---:|
| overall_accuracy | 0.5 |
| conditional_accuracy | 1.0 |
| valid_output_coverage | 0.5 |
| macro_f1 | 0.666667 |

每类：precision = 1，recall = 0.5，F1 = 2/3。

`metrics.test.ts` T03 断言这四个值。T04（一类全无效）期望 macro 0.75，T07（缺一半结果
文件）期望 overall 0.5 / coverage 0.5，T08（重复 case）只计一次并标记 `incomplete`，
T11（多余 case）报告但不计入。

## 4. 风险指标（§7 A/B/C/D）

| 风险 | 分母 | 含义 |
|---|---|---|
| A `false_correct` | 非 `correct_understanding` 的金标签样本 | 把非正确判成正确 |
| B `misconception_missed` | `misconception_present` 样本 | 漏掉误区 |
| C `other_error_attributed` | 带 `other_knowledge_error` 属性的样本 | 把其他错误归因为目标误区 |
| D `insufficient_as_correct` | `insufficient_evidence` 样本 | 证据不足却判正确 |

另报 `misconception_invalid`（误区样本没有有效输出）与 `misconception_as_correct`。

## 5. 实际数值

### 5.1 手算夹具（`F01-F10-after.json` F05）

```
overall_accuracy      0.5
conditional_accuracy  1.0
coverage              0.5
macro_f1              0.6666666666666666
```

### 5.2 fixture 全量运行（`assets/metrics/smoke-fixture-c2.json`）

E1 与 E2 均为 overall 1.0 / macro 1.0 / coverage 1.0，`both_correct` 48。这是夹具按金
标签构造回复的结果，只说明链路正确。

风险指标的分母：A 32、B 15、C 7、D 12，分子全为 0。

## 6. 未验证

- E0 的诊断指标需要人工代理规则，本轮不报告（见 `baseline-fairness.md` 第 5 节）。
- 真实模型的数值未产生：`REAL_MODEL_CALLS_ZERO`。
