# 真实入口集成验收（S06）

## 1. 方式

- 启动本地模拟 Provider（`scripts/b2b3/__tests__/mock-provider.ts`，127.0.0.1，OpenAI 兼容）；
- 通过真实入口执行：I04/I05/I14/I18 以子进程调用
  `scripts/e52-b2b3-experiment.mts`；I01–I03、I06–I13、I15–I17 在进程内调用
  `runExperiment`——CLI 只是参数解析层，两种方式走同一套门禁、账本、计划冻结、任务状态机
  与解析逻辑，没有为测试另写简化 runner；
- 模拟 Provider 记录它实际收到的请求数、顺序、Prompt 哈希与回复；
- 测试授权写入临时目录，与 `assets/authorization/execution-authorization.json` 完全隔离；
- 测试数据的 `annotation_status` 在临时副本里改为 confirmed（模拟人工确认步骤），正式
  `candidate-3.jsonl` 保持 `pending`。

## 2. 结果矩阵

| 编号 | 场景 | 期望 | 实际 |
|---|---|---|---|
| I01 | 未授权启动 | HTTP 0 | 0，`STAGE_AUTHORIZED` |
| I02 | 数据集哈希不符 | HTTP 0 | 0 |
| I02b | 配置哈希不符 | HTTP 0 | 0 |
| I03 | 标注记录为空 | HTTP 0 | 0 |
| I04 | 正常 pilot | 3 计划 + 9 评分 | 12，全部符合 |
| I05 | 正常 main | 12 计划 + 144 评分 | 156，账本 156 |
| I06 | 执行 50 次后中断 | 剩余恢复，总预算不超 156 | 50 → 恢复后 156 |
| I07 | 请求已发未保存 | 不静默重复 | 冻结 unknown，账本 ≥ Provider 计数 |
| I08 | 回复已存未提交 | 离线恢复 | 无新请求，结果补齐 |
| I09 | 首次计划非法 | 不重复生成 | 计划请求恒为 1，E2 记 plan_unavailable |
| I10 | 同授权并发两进程 | 不重复执行 | 最多一个进入调用阶段 |
| I11 | 改 run_id | 拒绝 | `STAGE_AUTHORIZED`，HTTP 0 |
| I12 | 源码清单不符 | 调用前拒绝 | `EXPERIMENT_SOURCE_FROZEN`，HTTP 0 |
| I13 | 连续五次故障 | 停止并持久化 | 第 5 次后停止，计划记 provider_failure |
| I14 | 已完成再运行 | HTTP 0 新增 | 0 |
| I15 | 授权撤销 | 不继续 | HTTP 0 |
| I16 | 未实现阶段 | HTTP 0 | 退出码 2，`STAGE_NOT_IMPLEMENTED` |
| I17 | E2 原始引文非法 | 引文与资格统计一致 | `runner.test.ts` S04-04：提交 1、来源率 0、资格 false |
| I18 | 缺失部分评分结果 | 全样本指标正确且 INCOMPLETE | `run_status: INCOMPLETE`，`result_missing: 1` |

另有成本限制用例：`approved_cost_limit` 存在但 `cost_limit_enforcement` 为空 → 拒绝。

## 3. 关键数字

### I05 主实验（48 条，candidate-3）

```
模拟 Provider 收到      156
  计划                  12
  E0                    48
  E1                    48
  E2                    48
账本唯一调用            156
预算                    issued 156 / approved 156 / remaining 0
```

### I06 恢复

```
第一次运行（第 50 个 result_committed 处终止）
  Provider 收到 50
第二次运行（同授权、同目录）
  planned_calls = 106
  50 + 106 = 156 ≤ 156 → 通过
  Provider 累计 156
```

### I08 离线恢复

```
崩溃点：raw_response_saved 之后、result_committed 之前
恢复后 Provider 总数 = 156（与账本一致），无重复请求
```

## 4. 真实 fixture 主实验（交付证据）

在正式交付目录中执行（不是临时目录）：

```
node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts \
  --provider fixture --stage main \
  --dataset docs/e5/E5.2-B2-B3-R2/assets/dataset/candidate-3.jsonl \
  --annotations docs/e5/E5.2-B2-B3-R2/assets/annotations/annotation-records.jsonl \
  --run-id fixture-main-c3 \
  --run-dir docs/e5/E5.2-B2-B3-R2/assets/runs/fixture-main-c3 \
  --ledger-dir docs/e5/E5.2-B2-B3-R2/assets/call-ledger/fixture-main-c3
```

结果（清单修正后按新源码重跑，`run.json` 绑定清单哈希 `0d769c2e…`）：

```
cases 48 / calls 156 / byStatus { ok: 156 }
plans 12 条全部 valid
source_manifest_sha256 0d769c2edc88a0dd7199e479ff5fefa2a8095b3dc1e3b943987fc41a381fbbe2
```

指标：

```
run_status COMPLETE
E1 accuracy 1.0  macro_f1 1.0  coverage 1.0  joint 1.0
E2 accuracy 1.0  macro_f1 1.0  coverage 1.0  joint 1.0
paired both_correct 48
```

这些数字是 fixture 按金标构造回复的结果，只证明链路正确，**不是模型能力证据**。

## 5. 交错顺序

`armOrder(index)` 按样本轮换：

```
E0 → E1 → E2
E1 → E2 → E0
E2 → E0 → E1
```

顺序在计划生成之后固定，不随观察到的模型表现改变。结果文件与账本都按 case/arm 记录实际
执行顺序。

## 6. 证据

- `assets/test-logs/experiment-tests.txt`：11 文件 / 140 用例，退出码 0
- `assets/concurrent-execution/`：I10、S01-03b 原始日志
- `assets/interruption-recovery/`：I06–I09 原始日志
- `assets/mock-provider/README.txt`：模拟 Provider 说明
- `assets/runs/fixture-main-c3/`、`assets/call-ledger/fixture-main-c3/`
