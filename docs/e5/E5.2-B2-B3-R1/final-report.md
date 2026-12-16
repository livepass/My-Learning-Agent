# E5.2-B2-B3-R1 最终报告

## 1. 基线与范围

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` |
| 分支 | `feat/e52-b2-diagnostic-assessment` |
| 父提交（B2-B3 交付） | `0c65bc730bc903f362ec2eb4f322ef0a58790684` |
| 父提交 tree | `75435ccf520a1da705ce90e62adaf0d23e4e21be` |
| 实验源码提交（B2-B3） | `9452e0e659a5741eb637574a164e90c9722c7c9a` |
| 实验源码 tree | `416c2120bd7c5ea56e338095db9ceac37d53504c` |
| B2-B2 已测生产源码 | `abc5249f0b8d90e76e5ff78629958fe66cecee58` |
| 远程 main（实测） | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb` |
| 任务书所记远程 main | `4c21b7e4777951f46935b4df03ce8595f17102de`（已被 PR #34 取代） |
| 交付提交 | 记录在 `assets/git/delivery.txt`（交付提交之后回填，见第 9 节） |

远程 main 的差异原因：B2-B3 交付已通过 PR #34 合入 main，`f68f29a` 是那次合并的提交。
当前 `HEAD` 是 `origin/main` 的祖先，本轮提交不会与 main 分叉。**未修改 main，未创建
PR，未自动合并。**

**生产代码：零改动。** `git diff --name-only 0c65bc7 -- apps electron packages` 与
`git status --porcelain -- apps electron packages` 均无输出。

## 2. §18 十八问

### 1. 上一轮 F01–F10 分别如何处理？

全部复现（`reproduction-before/F01-F10-before.json`，通过 `git show 9452e0e` 读取旧源码，
不手抄），全部修复（`reproduction-after/F01-F10-after.json`）。逐项对照见
`defect-reproduction.md`。没有未修复项。

### 2. 正式模型调用是否受到全部授权门禁约束？

是。`scripts/b2b3/authorization.ts` 的 `checkExecutionGate` 在 `main()` 中先于任何
Provider 调用执行，检查 §3.3 的八项条件并返回**全部**失败原因。授权文件当前为
`pending`，八项条件全部失败，真实运行在发出请求前终止（`execution-authorization.md`
第 4 节记录了实际拒绝输出）。

### 3. 实际调用次数是否存在突破预算的可能？

不会。预算来自持久化账本：`reserve()` 在请求发出**之前**追加 `started` 行，`used()`
按唯一 `call_id` 计数，失败、超时、结果未知的调用都计入；进程重启、两个进程共用目录
都不重置。`approved_max_calls` 为 null 时 live 运行无法通过门禁；即使通过，
`reserve()` 在超限时抛 `BudgetExhaustedError`。

### 4. 计划生成失败后是否还会自动重新生成？

不会。计划按**唯一题目**迭代，`PlanStore.save` 对已存在记录返回 false，失败结果
（`provider_failure` / `invalid_plan`）冻结，该题其余样本的 E2 统一记 `plan_unavailable`。
F03 复现显示旧代码会按样本重试，新代码第二次 `save` 返回 false、唯一题目数为 1。

### 5. 主实验中断后是否会重复执行已完成评分？

不会。运行目录 `run.json` 记录每个已完成臂，结果文件只写一次、永不覆盖；恢复时
`isCompleted` 命中即读缓存。实测：同一命令运行两次，第二次 0 次新调用，账本仍为
156 个唯一 call_id（`assets/recovery/smoke-fixture-c2/resume.txt`）。

### 6. 冻结计划是否能够跨进程复用？

能。计划以文件形式持久化，含生成 Prompt、原始回复、校验结果、冻结计划与各自哈希。
新进程 `PlanStore.load` 读取后直接复用（`plan-freeze.test.ts` P04）；文件被改动会被
哈希检测（P07）。

### 7. E1 普通评分是否与另外两组公平对齐？

是。三组共用 `validateOrdinary` → `validateAssessmentCandidate`；E1 的 `result` 不是
模型自报，而是按 rubric 逐项判定由服务端重算。E1 的 Prompt 同时明确目标是**历史**
误区，避免“已登记即应判误区”的先验。

### 8. 无效模型输出是否进入正式评价分母？

进入。`overall_accuracy = correct / expected_samples`，`expected_samples` 为数据集样本
数；另报 `conditional_accuracy`（分母为有效输出）与 `valid_output_coverage`。
T03：24/48 有效且全对 → overall 0.5、conditional 1.0、coverage 0.5、macro-F1 0.666667。

### 9. 引文真实性是否基于原始模型输出计算？

是。`quotes.ts` 从原始回复的引文字段提取，不经过资格化过滤；空字符串不计为来源；
非字符串、超长、不在作答中分别计数。F06 手算：2 条提交 1 条真实 → 来源率 0.5（旧实现
报告 1.0）。

### 10. 原 48 条候选数据存在哪些具体问题？

六类已知问题 D01–D06，加上逐条审核发现的问题：36 条引文是概括而非原文；4 条“其他
知识错误”实际是正确陈述；1 条把目标误区同时标为其他知识错误；1 条“替代表达”就是
参考答案；3 处属性与实际作答不符。详见 `dataset-review.md` 第 3–4 节。

### 11. 本轮修改了多少条样本、多少条标签及多少条属性？

46/48 条样本有改动（2 条未动），改动 7 条认知标签、6 条普通评分标签、24 条属性集、
23 条作答文本、36 条引文依据、3 道题目。逐条前后差异在 `revision-log.jsonl`。

### 12. 当前数据集是否真正完成人工标注？

没有。48 条 `annotation_status` 仍为 `pending`，`annotation-records.jsonl` 是空文件。
盲审表、对照表、记录模板与规范已就绪，等待人类审核者。这是 `HUMAN_ANNOTATION_PENDING`
的正常等待状态，不是数据冻结完成。

### 13. 是否增加了足够有区分价值的困难样本？

覆盖目标全部达到或超过：其他知识错误 7（目标 6）、结果正确认知错误 4、结果错误认知
正确 4、替代表达 4、明确矛盾 5（目标 4）、自我纠正 3、提示辅助 3、完全无关 12（目标 3）。
样本属性允许重叠，总数大于样本数。

### 14. 两个权威误区能否在语义层面得到区分？

工程链路可以。真实 HTTP 链路（不替换 `validateRequest`）下 10/10 用例符合预期：
M1 计划只提赋值，M2 计划提外层/内层/嵌套/浅拷贝；交叉作答在对方计划下均为
`insufficient_evidence`；身份与语义两项隔离标志均为 true。这是链路能力证据，不是
真实模型能力证据。

### 15. 是否已经具备独立预运行的执行条件？

工程条件具备：3 道独立题、3 条作答、12 次调用、独立目录，fixture 预运行 12/12 ok。
外部条件不具备：Provider/Model 未确认、预算未批准（`PILOT_EXECUTION_APPROVAL_PENDING`）。

### 16. 是否仍存在未确认的真实模型配置？

存在。`docs/e5/E5.2-B2-B3/assets/configurations/experiment.json` 仍是
`REPLACE_WITH_PROVIDER_ID` / `REPLACE_WITH_MODEL_ID` / `https://REPLACE_WITH_ENDPOINT/v1`
占位符；`PROVIDER_CONFIG_READY` 会拒绝占位符配置（`authorization.test.ts` 有专门用例）。

### 17. 是否发生任何未经授权的真实模型调用？

没有。`REAL_MODEL_CALLS_ZERO`。所有运行使用 fixture Provider；live 路径只在测试夹具
中执行门禁判断，没有发出网络请求。`assets/call-ledger/` 中的 156 次调用全部为 fixture。

### 18. 是否修改了冻结生产机制？

没有。§15 列出的十个生产文件相对 `0c65bc7` 无 diff；`apps`、`electron`、`packages`
目录整体无改动。生产诊断规则、Prompt、普通评分、B1 权威、B3 适配器与状态机均未触碰。

## 3. 交付内容

| 类别 | 内容 |
|---|---|
| 实验代码 | `scripts/e52-b2b3-experiment.mts`、`scripts/e52-b2b3-metrics.mts`（重写）；`scripts/b2b3/`（13 个模块 + 9 个测试文件）；5 个 R1 脚本；`vitest.b2b3.config.ts` |
| 数据集 | `assets/dataset/candidate-2.jsonl`（sha256 `86427cb6…`）、修订日志、清单、哈希 |
| 标注包 | `assets/annotations/`：盲审表 48 条、对照表 48 条、空记录文件、空分歧文件 |
| 语义隔离 | `assets/semantic-isolation/isolation.json`（10 用例） |
| 预运行 | `assets/pilot-dataset/`、`assets/pilot-fixture/`（12 次调用） |
| 运行证据 | `assets/runs/smoke-fixture-c2/`、`assets/call-ledger/`、`assets/plan-freeze/`、`assets/quote-tests/`、`assets/recovery/`、`assets/metrics/`、`assets/confusion-matrices/` |
| 测试日志 | `assets/test-logs/`：实验测试、定向生产测试、B3 隔离、类型检查、构建、空白检查、生产差异 |

## 4. 关键结果

| 项 | 结果 |
|---|---|
| 实验脚本测试 | 9 文件 / 101 用例通过 |
| 定向生产测试 | 4 文件 / 142 用例通过 |
| B3 隔离定向测试 | 2 文件 / 21 用例通过 |
| 实验脚本类型检查 | 退出码 0 |
| `npm run build` | 成功 |
| `git diff --check` | 退出码 0 |
| 生产目录差异 | 0 行 |
| fixture smoke 运行 | 48 案例 / 156 调用 / 全部 ok |
| 账本 | 312 行 / 156 唯一调用 |
| 恢复验证 | 第二次运行 0 次新调用 |
| 语义隔离 | 10/10 符合预期 |

## 5. 验收矩阵

`acceptance-matrix.md`：G01–G30 全部 PASS，X01–X05 全部 BLOCKED（人工标注、数据集冻结、
Provider/Model 确认、预运行预算、主实验预算）。**准备完成不等于外部授权已满足。**

## 6. 已知限制

见 `known-limitations.md`。要点：未执行真实模型；数据集是候选版本；可能只有一名人工
审核者；引文语义正确性未验证；E0 无诊断结论；计划语义质量只能人工判断；语义隔离只
证明链路能力；重复性/出题/全链路批次未启动。

## 7. 状态登记（§20）

```
E52_B2B3_R1_EXPERIMENT_PREPARATION_PASS

EXECUTION_AUTHORIZATION_GATE_PASS
CALL_BUDGET_PROTECTION_PASS
PLAN_FREEZE_RECOVERY_PASS
BASELINE_FAIRNESS_PASS
METRIC_CORRECTION_PASS
QUOTE_STATISTICS_PASS
CANDIDATE_DATASET_REVISED
SEMANTIC_TARGET_ISOLATION_PASS

ANNOTATION_REVIEW_PACKAGE_READY
HUMAN_ANNOTATION_PENDING

PROVIDER_CONFIGURATION_PENDING
PILOT_EXECUTION_APPROVAL_PENDING
MAIN_EXECUTION_APPROVAL_PENDING

REAL_MODEL_CALLS_ZERO
PRODUCTION_MECHANISM_UNCHANGED
B3_NOT_STARTED
```

以上状态仅表示研发方完成实验准备，不代表人工标注已确认，也不代表真实模型调用已获授权。

## 8. 下一步执行顺序

```
人工审核 48 条并确认
→ 确认 Provider 与 Model，冻结运行配置
→ 批准 12 次预运行预算
→ 预运行验证
→ 正式冻结数据集与标注
→ 批准 156 次主实验预算
→ E0/E1/E2 正式真实实验
→ 按实际结果决定剩余实验
```

## 9. 交付提交记录

交付提交 SHA 与其 parent、tree 记录在 `assets/git/delivery.txt`。该文件在交付提交之后
由一次独立的记录提交写入，因此不包含在交付提交本身中。
