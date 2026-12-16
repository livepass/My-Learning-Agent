# 缺陷复现与修复对照（F01–F10）

复现对象：B2-B3 实验源码 `9452e0e659a5741eb637574a164e90c9722c7c9a`。
复现方式：`scripts/b2b3/reproduce.ts` 通过 `git show` 读取旧文件原文（不手抄），
再用最小夹具跑出缺陷行为。修复后对照：`scripts/b2b3/verify-fixes.ts`。

原始输出：

```
assets/reproduction-before/F01-F10-before.json
assets/reproduction-before/F01-after.json
assets/reproduction-after/F01-F10-after.json
```

## 汇总

| 编号 | 缺陷 | 复现证据 | 修复 | 修复后证据 |
|---|---|---|---|---|
| F01 | 授权门禁不完整，且先切片后检查 | 48 条中仅 1 条 confirmed，`--limit 1` 时旧脚本认为可运行 | 全量数据集先检查；`--limit` 不得改变覆盖；八项条件逐一校验 | 未批准授权被拒，8 项条件全失败；`--limit 1` 被拒 |
| F02 | 预算与停止条件无强制 | 旧源码无 ledger、无 `maxCalls` | 持久化账本，调用前预留；失败/未知均计费；连续 5 次故障停止 | 预算 2 的第 3 次调用抛 `BudgetExhaustedError`；连续 5 次故障触发停止 |
| F03 | 计划失败后按样本重复生成 | 1 个题目 4 条样本，失败计划被尝试 2 次 | 唯一题目只生成一次；首次结果冻结，不覆盖 | 第二次 `save` 返回 false，旧记录保留；唯一题目数 1 |
| F04 | 无中断恢复，结果会被覆盖 | 第二次运行覆盖第一次文件 | 运行目录绑定哈希；结果文件只写一次；绑定变化拒绝恢复 | 第二次写入返回 false，值仍为 `first`；数据集哈希变化时拒绝恢复 |
| F05 | Accuracy 以“有效输出”为分母 | 24/48 有效且全对 → 旧 accuracy 1.0 | 正式分母 = 数据集样本数；另报 conditional 与 coverage | 同一输入：overall 0.5 / conditional 1.0 / coverage 0.5 |
| F06 | 引文统计被资格过滤 | 旧分母取 `evaluation.outcome.judgments` → 2 条引文只统计 1 条 | 从原始模型输出提取全部引文字段；空串不算来源 | 同一输入：source_rate 0.5（旧 1.0） |
| F07 | E1 普通评分未走生产校验 | 旧代码直接读 `ordinary?.result` | E0/E1/E2 共用 `validateAssessmentCandidate` | E1 缺少 rubric 项 / result 与判定矛盾时被拒（`arms.test.ts` 4–7） |
| F08 | 数据集标签与属性错误 | 见 `dataset-review.md` 的 D01–D06 | candidate-2 逐条审校 | 48 条校验 0 error 0 warning |
| F09 | M2 身份正确但计划语义仍是 M1 | `authority-chain-2.json` 计划指标为 `c_assign`/`c_copy` | 每个目标独立题目与计划；真实 HTTP 交叉验证 | 10 个用例全部符合预期，语义隔离成立 |
| F10 | 缺 pilot / 重复性 / 全链路准备 | 旧目录无 pilot 数据集 | 3 题独立 pilot，12 次调用；重复性与全链路保留协议未启动 | `assets/pilot-fixture` 12 次调用全部 ok |

## F01 细节

旧代码（`9452e0e:scripts/e52-b2b3-experiment.mts`）：

```
L568: const samples = LIMIT ? all.slice(0, LIMIT) : all;
L573: const pending = samples.filter((item) => item.annotation_status !== "confirmed");
```

先切片，再检查。48 条中只有第 1 条 confirmed 时，`--limit 1` 让旧脚本认为“无待确认样本”。

修复后：

- `checkCoverage` 在读取数据集之后、切片之前检查：main 阶段 `--limit` 必须等于 48；
- 门禁对 `allSamples` 检查，不看切片；
- 授权状态为 `pending` 时八项条件全部失败（`F01-after.json`）。

## F02 细节

账本把预算变成文件事实：

- `reserve()` 在发出请求**之前**追加 `started` 行；
- `used()` 按唯一 `call_id` 计数，start/complete 两行只算一次；
- 失败、超时、结果未知的调用都留在账本里；
- 两个进程共用一个目录时预算不重置（`ledger.test.ts`）。

## F03 细节

旧代码 `if (planByQuestion.has(sample.question_id)) continue;` 只在**成功**时写入 map，
失败的计划不在 map 里，于是下一条同题样本会再次生成。修复后 `PlanStore.save` 对已存在
记录返回 false，`loadPlans` 先按题目去重再逐题生成。

## F04 细节

旧脚本把指标写到固定路径（`metrics/${STAGE}-${PROVIDER}.json`），第二次运行直接覆盖。
修复后每次运行是一个目录：`run.json` 记录绑定，`results/` 每例每臂一个文件，已存在
即拒绝写入。

## F05 细节

旧公式 `accuracy: correct / classified`。24/48 有效且全部正确时报告 1.0。修复后：

```
overall_accuracy      = correct / expected_samples
conditional_accuracy  = correct / valid_outputs
valid_output_coverage = valid_outputs / expected_samples
```

`assets/reproduction-after/F01-F10-after.json` 的 F05 节给出同一输入下的 0.5 / 1.0 / 0.5，
macro-F1 = 0.666667。

## F06 细节

旧代码从资格化之后的判定里取引文，被降级为 `not_observed` 的引文从分母中消失。
修复后 `extractRawQuotes` 直接读原始回复的 `diagnostic_observations.judgments`，
并显式把空字符串排除在“来源”之外（`"".includes` 为 true 是原实现的隐患）。

## F07 细节

旧代码：

```
L380: ordinary_result: typeof ordinary?.result === "string" ? ordinary.result : null,
```

E1 的普通评分没有经过 `validateAssessmentCandidate`，因此缺少 rubric 项或 result 与
逐项判定矛盾时仍被接受。修复后三条臂都调用同一个 `validateOrdinary`。

## F09 细节

`authority-chain-2.json` 的目标是 M2（浅拷贝递归复制），但冻结计划的指标是
`c_assign` / `c_copy` / `m_independent` / `m_copy_on_assign`——描述的是 M1（赋值复制）。
身份链全等，语义不对应。修复见 `semantic-target-isolation.md`。

## 未修复项（如实记录）

- 引文的**语义**正确性无法由代码判定，只能由人工审核（`known-limitations.md`）。
- 结构合法但目标偏离的计划不会被结构验证器发现，只能由语义隔离检查与人工审核发现。
