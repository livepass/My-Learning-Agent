# 计划冻结、失败登记与中断恢复

## 1. 题目迭代与样本迭代分离（§5）

一个题目有 4 条作答。计划生成按**题目**迭代，评分按**样本**迭代。

`uniqueQuestions(samples)` 先按 `question_id` 归并，并核对题目身份字段
（`target_id` / `target_description` / `question` / `reference_answer` / `ordinary_rubric`）。
同一 `question_id` 出现不同内容时直接抛错，不静默取第一条。

## 2. 计划状态

```
not_started | request_started | valid | invalid_plan | provider_failure | request_outcome_unknown
```

首次结果即冻结。`PlanStore.save` 对已存在记录返回 `false`，不覆盖。因此：

- 计划生成失败（`invalid_plan` 或 `provider_failure`）只记录一次，不会因为同题还有
  其他样本而重新生成（F03）；
- 进程重启后 `load` 到旧记录，直接复用或直接沿用失败结论。

## 3. 冻结内容

每条记录保存：

```
question_id  target_id  question_version  status
generation_prompt  generation_prompt_sha256
raw_provider_reply  validation_result
frozen_plan  frozen_plan_sha256
generation_call_id  model_identity  reason
```

原始回复与 Prompt 都落盘，便于事后核对模型当时看到什么、答了什么。

## 4. 计划输入白名单（§5）

`buildPlanPrompt` 只接受四个字段：

```
target_description  question  reference_answer  ordinary_rubric
```

禁止字段：`student_answer`、`gold_diagnosis`、`gold_ordinary_result`、`gold_evidence`、
`gold_explanation`。`plan-freeze.test.ts` 的 P11 用一个哨兵字符串放在非白名单字段里，
断言它不会出现在 Prompt 中。

`F01-F10-after.json` 的 `plan_prompt_contains_question` 为 true，
`plan_prompt_forbidden_fields` 列出上述五个字段。

## 5. 运行目录与恢复

`scripts/b2b3/run-state.ts`。

- `run.json` 记录绑定：`run_id`、`stage`、`provider`、源码 commit/tree、数据集哈希、
  配置哈希、每个题目的计划哈希；
- `results/<case>.<arm>.r<repeat>.json` 每例每臂一个文件；
- `writeResult` 遇到已存在文件返回 `false`，不覆盖（F04）；
- 恢复时逐字段比对绑定，任一不同即抛 `RunDirectoryError`，要求换一个 run id。

恢复流程：`isCompleted` 命中则直接 `readResult`，不再发请求、不再评分。

## 6. 实测

| 场景 | 结果 | 证据 |
|---|---|---|
| 同题 4 条作答 → 1 个题目 | 通过 | `plan-freeze.test.ts` P01 |
| 同题不同内容 | 报冲突 | P12 |
| 失败计划不重新生成 | 第二次 save 返回 false | P02 |
| 重启后复用冻结计划 | 通过 | P04 |
| Provider 失败保留原始回复 | 通过 | P03 |
| 计划文件被改动 | 哈希与内容不再一致，运行前比对可发现 | P07 |
| 白名单隔离 | 哨兵不出现 | P11 |
| 中断后恢复不重复评分 | 通过 | P05 / P06 |
| 数据集/配置/计划哈希变化 | 拒绝恢复 | P08 / P09 / 计划哈希用例 |
| 结果文件不覆盖 | 第二次写入返回 false | P10 |
| 实际运行恢复 | 第二次运行仍为 156 次调用，未新增 | `assets/recovery/smoke-fixture-c2/resume.txt` |

## 7. 未验证部分

- 真实模型下 `request_outcome_unknown` 的登记路径只在单测里覆盖（`markUnknown`），
  没有真实进程被杀的场景。
- 计划语义质量（计划是否真的描述目标误区）不由结构验证器保证，见
  `semantic-target-isolation.md`。
