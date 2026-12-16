# 三组对照的公平性

## 1. 三组定义

| 组 | 输入 | 输出 |
|---|---|---|
| E0 | 题目 + rubric + 参考答案 + 学生作答 | 普通评分 |
| E1 | E0 的全部输入 + 目标误区描述 + 四类判定定义 | 普通评分 + 直接诊断结论 + 引文 |
| E2 | E0 的全部输入 + 冻结的诊断计划（指标与证据组） | 普通评分 + 逐指标观察（由生产规则推导结论） |

E2 的结论不是模型写的，而是 `evaluateDiagnosis` 从逐指标观察推导出来的。E1 的结论
是模型直接写的。两者不可混为一谈。

## 2. 普通评分公平性（F07）

三个组都用同一个生产函数 `validateAssessmentCandidate`：

```
E0: parseAssessmentCandidate → validateOrdinary → result/score
E1: ordinary_assessment     → validateOrdinary → result/score
E2: parseAssessmentCandidate → validateOrdinary → result/score
```

E1 在旧实现里直接读 `ordinary_assessment.result`，缺少 rubric 项或 result 与逐项判定
矛盾时也会被接受（`reproduction-before/F01-F10-before.json` F07）。现在三条臂共用
`validateOrdinary`，`arms.test.ts` 的 4–7 号用例分别覆盖：缺 rubric 项、result 与判定
矛盾、正常、缺 `ordinary_assessment`。

`validateOrdinary` 会把模型的 `result` 丢掉，按 rubric 逐项判定重算 result 与 score。
所以 E1 的普通评分不是“模型自己说的”，而是服务端算的。

## 3. E1 的历史目标误区措辞

E1 的 Prompt 明确写：

> 以下是需要验证的**历史**目标误区。请只依据本次作答判断当前认知状态，不能因为该误区
> 已经登记就认定本次作答仍体现该误区。

没有这句话时，E1 有把“已登记误区”当作先验的倾向，会让 E1 在误区样本上虚高。加这句话
是让 E1 与 E2 面对同一条信息（目标描述），而不是多一条“应该判误区”的暗示。

## 4. 两层结果分开

每组都保留两层：

- 模型原始输出（`reply.text`，存于结果文件）；
- 服务端推导结果（`ordinary_result` / `verdict`）。

`assets/metric-tests/<run>/predictions.jsonl` 同时记录 `gold`、`gold_ordinary` 与三组的
`verdict` / `ordinary_result`，便于事后区分“模型说错了”与“服务端推错了”。

## 5. E0 的局限

E0 只做普通评分，没有诊断结论。任何“E0 诊断准确率”的说法都需要一个把普通评分映射
到诊断标签的代理规则，而该规则**未经人工验证**。本轮不报告 E0 诊断指标，只报告其
普通评分准确率，并在指标文件里标注 `NOT_VERIFIED`。

## 6. fixture 结果不代表能力

`assets/metrics/smoke-fixture-c2.json` 的 E1/E2 准确率都是 1.0。这是夹具按金标签构造
回复的结果，只证明三组被喂进了正确输入、解析链路通畅。它不能作为模型能力证据。
