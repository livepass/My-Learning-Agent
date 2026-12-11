# 已知限制

## 1. 未执行真实模型

```
EXTERNAL_REAL_MODEL_CALLS_ZERO
```

所有运行使用 fixture Provider 或本地 127.0.0.1 模拟 Provider。fixture 主实验的
准确率 1.0 是按金标构造回复的结果，不是模型能力证据。

## 2. 数据集仍是候选版本

candidate-3 的 48 条标签由研究侧给出，`annotation_status` 全为 `pending`，
`annotation-records.jsonl` 为空。人工确认后才能把 `DATASET_FROZEN` 与
`HUMAN_ANNOTATION_CONFIRMED` 置真。

若最终只有一名人工审核者，标注记录必须登记 `annotation_limitation: single_annotator`；
单标注者无法估计标注者间一致性，不得用 AI 审校冒充第二名标注者。

## 3. 引文语义正确性未验证

服务端只验证引文是否为作答子串、长度与类型是否合法。模型引用真实存在但被读反的文字时，
自动校验发现不了。第 4 层（人工语义审核）本轮未做。

## 4. E2 双轨耦合

生产把普通评分与专项观察从同一回复解析，因此 E2 的普通评分失败会连带移除专项 verdict。
指标如实报告 `joint_assessment_valid`，但不修改生产机制去消除这一耦合。E1 没有此耦合，
两组在 `diagnostic_track_valid` 上的比较因此不是完全对等的——这是实验设计必须承认的差异。

## 5. E0 没有诊断结论

E0 只做普通评分。任何 E0 诊断指标都需要一个未经人工验证的代理规则，本轮不报告。

## 6. 计划语义质量只能人工判断

`validateDiagnosticPlan` 只检查结构。结构合法但描述另一个误区的计划能通过验证；
这类问题进入计划语义审核流程（R1 已用真实 HTTP 链路验证 M1/M2 可区分，但那是链路能力）。

## 7. 未实现阶段

`repeatability`、`generation`、`production-chain` 会以 `STAGE_NOT_IMPLEMENTED` 拒绝
（退出码 2），不会执行普通主循环。对应实验数据不存在。

## 8. 成本限制

本轮不假定模型价格。授权中的 `approved_cost_limit` 若存在，必须同时提供
`cost_limit_enforcement`，否则门禁拒绝；在没有可靠计价规则前，费用约束登记为
`COST_LIMIT_NOT_VERIFIED`，由用户确认调用次数、最大输出 Token 与费用约束。

## 9. 锁的适用范围

排他锁是单机文件锁。多机同时运行同一授权不在保护范围内；本轮不实现分布式锁，这是任务书
允许的范围。

## 10. 远程 main

实测 `origin/main` 为 `f68f29a`（PR #34 合入 B2-B3）。本轮未修改 main、未创建 PR。
