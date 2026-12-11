# 独立预运行协议

## 1. 目的（§12.1）

在正式实验之前验证：Provider 接口兼容、输出长度足够、JSON 结构合规、计划生成成功、
E1/E2 可解析、账本正确、成本与延迟可记录。

**不使用正式 48 条样本做预运行调试。**

## 2. 数据集

`assets/pilot-dataset/pilot.jsonl`，3 道独立题、3 条作答，每领域一道：

| case_id | 领域 | 目标 | 标签 |
|---|---|---|---|
| `P_PY_01` | python | 认为字典赋值会自动复制字典 | correct_understanding |
| `P_PR_01` | probability | 认为 P(A\|B) 与 P(B\|A) 总是相等 | misconception_present |
| `P_EN_01` | english | 认为 used to 与 would 总是可以互换 | partial_understanding |

与正式数据集的 12 道题、48 条作答均不重复。标签由构造确定，标注记录
`pilot-annotations.jsonl` 的 `source` 为 `pilot_construction`，不冒充人工标注。

生成脚本：`scripts/e52-b2b3-r1-pilot.mts`。

## 3. 调用计划

```
3 次计划生成 + 3 × 3 = 9 次评分 = 12 次调用
```

## 4. 运行方式

fixture 模式（本轮已执行）：

```
node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts \
  --provider fixture --stage pilot \
  --dataset docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl \
  --annotations docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot-annotations.jsonl \
  --run-id pilot-fixture \
  --run-dir docs/e5/E5.2-B2-B3-R1/assets/pilot-fixture \
  --ledger-dir docs/e5/E5.2-B2-B3-R1/assets/pilot-fixture/ledger
```

真实模型模式（**未执行**，需要单独批准）：

```
node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts \
  --provider live --stage pilot \
  --dataset docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl \
  --annotations docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot-annotations.jsonl \
  --config <frozen-config.json> --authorization <execution-authorization.json> \
  --run-id pilot-live \
  --run-dir docs/e5/E5.2-B2-B3-R1/assets/pilot-fixture/live \
  --ledger-dir docs/e5/E5.2-B2-B3-R1/assets/pilot-fixture/live/ledger
```

真实模式仍受完整门禁约束：授权文件必须 `approved`、`approved_stages` 含 `pilot`、
`approved_max_calls ≥ 12`、Provider/Model 与授权一致、环境中有凭证。

## 5. fixture 预运行结果

```
run: pilot-fixture
cases: 3
calls: 12
byStatus: { ok: 12 }
```

指标（`assets/pilot-fixture/metrics/pilot-fixture.json`）：

```
E1 accuracy 1.0  macro_f1 0.75  coverage 1.0
E2 accuracy 1.0  macro_f1 0.75  coverage 1.0
paired both_correct 3
```

macro-F1 为 0.75 而不是 1.0，因为只有 3 个类别出现（correct / misconception / partial），
未出现的 `insufficient_evidence` 类 F1 为 0。这是正确的口径，不是错误。

结果全部在 `assets/pilot-fixture/` 下：`plans/`、`results/`、`ledger/`、`metrics/`、
`confusion-matrices/`。**没有进入正式主实验目录。**

## 6. 预运行后允许的调整（§12.4）

若发现接口不兼容、`max_tokens` 不足、解析兼容问题、Prompt 格式冲突，可在正式冻结前做
最小适配，并登记原因与影响范围。

不允许根据预运行中的具体语义答案，定向修改生产诊断规则以提高准确率。

预运行之后冻结最终运行配置与实际调用协议。

## 7. 当前状态

```
PILOT_EXECUTION_APPROVAL_PENDING
```

fixture 预运行证明脚本可用；真实 Provider 未确认、预算未批准，真实预运行未执行。
