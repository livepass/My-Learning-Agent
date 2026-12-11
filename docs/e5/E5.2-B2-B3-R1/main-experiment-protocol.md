# 主实验协议

## 1. 范围

本轮的正式主实验是 **12 道固定题的计划生成（12 次）+ 48 条样本的三组评分（144 次）**。
重复稳定性（72）、出题质量（12）、完整链路（18）属于第三、四批，本轮未启动。

## 2. 三组对照

| 组 | 输入 | 输出 | 判定来源 |
|---|---|---|---|
| E0 | 题目、参考答案、rubric、作答 | 普通 `result` / `score` / `feedback` | 生产普通评分：`buildScoringPrompt` → `parseAssessmentCandidate` → `validateAssessmentCandidate` |
| E1 | 同上 + 目标误区描述 + 四类定义 | `ordinary_assessment` + `diagnosis{verdict, explanation, evidence_quotes}` | 模型直接给 verdict；适配器只校验结构 |
| E2 | 同上 + 冻结计划（指标 + 证据组） | 普通评分 + 逐指标观察 | 生产解析 + 引文资格 + `evaluateDiagnosis` 推导 |

三组拿到同一份题目、参考答案、rubric 与作答，只改变评分诊断机制。

**E1 的普通评分也走 `validateAssessmentCandidate`**（F07 修复）：上一版直接读
`ordinary.result`，生产会拒绝的回复在这里被当成合法。现在三组共用 `validateOrdinary`。

E1 的 Prompt 明确写出“待验证的**历史**目标误区”，并要求只依据本次作答判断，不能因为
误区已登记就认定本次作答仍体现它。上一版措辞会让 E1 拿到比 E2 更强的先验。

## 3. 固定题计划

- 12 道题，每题的计划**只生成一次**并冻结，供该题 4 条作答共享；
- 计划输入白名单：目标误区描述、题目、参考答案、rubric；
- 白名单以外字段（`student_answer`、`gold_diagnosis`、`gold_ordinary_result`、
  `gold_evidence`、`gold_explanation`）即使出现在样本里也不会进入 Prompt，
  `plan-freeze.test.ts` 用哨兵字符串验证；
- 计划状态：`not_started` / `request_started` / `valid` / `invalid_plan` /
  `provider_failure` / `request_outcome_unknown`，首次结果冻结，不按样本重试；
- 失败的计划不会被后续样本“重新生成”，该题 4 条作答的 E2 统一记
  `plan_unavailable`。

## 4. 调用顺序与模型身份

- 先完成 12 次计划生成，再按样本顺序评分；
- 每条样本内 E0 → E1 → E2 连续执行（三组交错，降低批次漂移）；
- 每次调用登记 `provider_id`、`model_id`、`request_sha256`、`plan_sha256`、
  `finish_reason`、token usage、延迟；
- `model_version` 由 Provider 决定；接口不提供时记 `version_source: "unavailable"`，
  不伪造版本号。

## 5. 门禁与覆盖

主实验开跑前必须通过：

```
PHASE_ZERO_EVIDENCE_PASS   语义隔离证据哈希一致
HUMAN_ANNOTATION_CONFIRMED 48 条全部 confirmed，标注记录逐条一致
DATASET_FROZEN             数据集哈希一致，48 样本 / 12 题目，case_id 唯一
EXPERIMENT_CONFIG_FROZEN   配置哈希一致
EXPERIMENT_SOURCE_FROZEN   源码 commit + tree 一致
PROVIDER_CONFIG_READY      凭证存在，非占位符，provider/model 与授权一致
CALL_BUDGET_APPROVED       已用 + 本次计划 ≤ 批准上限
STAGE_AUTHORIZED           status=approved，阶段在 approved_stages 内
```

`checkCoverage` 在切片前运行：`--stage main` 要求恰好 48 样本 / 12 题目，
`--limit` 只能等于 48，否则抛 `ArgumentError`。仅改 `--stage` 无法绕过。

## 6. 本轮实际执行

fixture 接线运行（`smoke-fixture-c2`，使用 candidate-2 数据集）：

```
cases: 48
calls: 156（12 次计划 + 144 次评分）
byStatus: { ok: 156 }
```

三组结果全部有效：E1/E2 `valid_outputs 48`、`invalid_outputs 0`、
`overall_accuracy 1`、`macro_f1 1`。E0 的普通评分同样 48/48 与金标一致。

**这些数字不构成能力证据**：fixture Provider 直接按金标签构造回复，只证明接线正确。
真实模型一次都没有调用。

## 7. 真实运行的命令形态

```
node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts \
  --provider live --stage main \
  --authorization docs/e5/E5.2-B2-B3-R1/assets/authorization/execution-authorization.json \
  --config docs/e5/E5.2-B2-B3/assets/configurations/experiment.json \
  --run-id main-live
```

配置文件当前仍是 `REPLACE_WITH_*` 占位符，`PROVIDER_CONFIG_READY` 不会通过。
未获批准前该命令只会被门禁拒绝，不会发出请求。

## 8. 状态

```
PROVIDER_CONFIGURATION_PENDING
PILOT_EXECUTION_APPROVAL_PENDING
MAIN_EXECUTION_APPROVAL_PENDING
REAL_MODEL_CALLS_ZERO
```
