# 已知限制

## 1. 未执行真实模型

```
REAL_MODEL_CALLS_ZERO
```

本轮没有发出任何真实 Provider 请求。所有指标数字来自 fixture Provider：它按金标签构造
回复，只证明接线与解析正确，**不构成模型能力证据**。

未执行的原因是外部授权缺失，不是技术障碍：

- 48 条样本的人工标注尚未完成（`HUMAN_ANNOTATION_PENDING`）；
- Provider / Model 尚未确认（`PROVIDER_CONFIGURATION_PENDING`）；
- 预运行与主实验预算未批准（`PILOT_EXECUTION_APPROVAL_PENDING`、
  `MAIN_EXECUTION_APPROVAL_PENDING`）。

## 2. 数据集是候选版本，不是冻结版本

`candidate-2.jsonl` 的 48 条标签由研究侧给出，`annotation_status` 全为 `pending`。
`annotation-records.jsonl` 是空文件。本轮没有、也不能代替人工填写。

标注包已就绪：盲审表、对照表、记录模板、规范与冻结门禁。人工完成后才能把
`DATASET_FROZEN` 与 `HUMAN_ANNOTATION_CONFIRMED` 置真。

## 3. 只有一名人工审核者的可能

若最终只有用户一名人类审核者，标注记录必须登记 `annotation_limitation:
single_annotator`。单标注者无法估计标注者间一致性（Cohen's κ 等），这是一个真实的
方法学限制，不得用 AI 审校冒充第二名标注者。

## 4. 引文语义正确性未验证

服务端只能验证引文是否为作答子串、长度与类型是否合法（`quotes.ts`）。模型引用一段
真实存在但被读反的文字时，自动校验发现不了。第 4 层（人工语义审核）本轮未做。

`assets/quote-tests/` 的 `qualification_rate` 是 0，因为 fixture 的引文全部逐字来自作答；
真实运行后该值会变化，需要人工逐条判断。

## 5. E0 没有诊断结论

E0 只做普通评分。任何“E0 诊断准确率”都需要一个把普通评分映射到诊断标签的代理规则，
而该规则未经人工验证。本轮不报告 E0 诊断指标。

## 6. 计划语义质量只能人工判断

`validateDiagnosticPlan` 检查结构：指标字段、证据组引用、身份绑定。它**不会**发现
“结构合法但描述的是另一个误区”的计划。`arms.test.ts` 第 12 例把这一点显式固定：
一个关于错误目标的计划能通过结构验证。这类问题必须进入计划语义审核流程（G26 用真实
HTTP 链路单独验证了 M1/M2 可区分，但那是链路能力，不是计划质量）。

## 7. 语义隔离只证明链路能力

`semantic-target-isolation.md` 的 10 个用例由确定性 fixture Provider 驱动。它证明
权威链路能承载 M1 与 M2 的区分，不证明真实模型能稳定区分。真实模型的语义区分能力
需要在主实验后单独评估。

## 8. 后续批次未启动

| 批次 | 调用 | 状态 |
|---|---:|---|
| 重复稳定性（12 样本 × 2 重复 × 3 组） | 72 | 未启动 |
| 出题质量对照 | 12 | 未启动 |
| 完整链路评分 | 18 | 未启动 |

脚本层面已有 `repeatability` / `generation` / `production-chain` 阶段名与对应门禁，
但没有对应的实验实现与数据。本轮不把它们写成已完成。

## 9. 远程 main 与任务书记录不一致

任务书记录远程 main 为 `4c21b7e`，实测为 `f68f29a`（PR #34 已合入 B2-B3 交付）。
这是事实变化，不是错误；`baseline-audit.md` 已如实记录。本轮未修改 main。

## 10. 结果文件的语言与编码

结果、日志、证据均为 UTF-8；Windows 下 Git 会提示 LF→CRLF 转换，不影响内容哈希
（哈希基于写入时的字节，与 Git 工作区换行无关）。
