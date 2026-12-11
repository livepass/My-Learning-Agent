# E5.2-B2-B3-R2 最终报告

## 1. 基线

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` |
| 分支 | `feat/e52-b2-diagnostic-assessment` |
| 父提交（首次交付的记录提交） | `1078b109cbcf3bc37f816a3170379c7fbb202420` |
| R1 记录提交 | `b517524f280aca88084dedafbd11756e37610dc8` |
| R1 实际交付 | `cda2ce0f4476e4aecf15453b4352a67614773e93` |
| B2-B3 交付 | `0c65bc730bc903f362ec2eb4f322ef0a58790684` |
| 首次交付提交 | `25f9b4bf05ef7044ffdea0fedc9dc7f30b83b6fe` |
| 实际实验源码（commit / tree） | `648a655ad22b7c7bac5d36a56bbf946d300fef30` / `8aed69cd952ae828461bf16be878b471a7d6eea1` |
| 实验源码清单 SHA256 | `0d769c2edc88a0dd7199e479ff5fefa2a8095b3dc1e3b943987fc41a381fbbe2`（27 文件） |
| 远程 main（实测） | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb` |
| 本次交付提交 | 记录在 `assets/git/delivery.txt`（交付提交后由记录提交回填） |

首次交付后发现 `SOURCE_MANIFEST_FILES` 把 `scripts/b2b3/stages.ts` 写了两次（28 项、27 个
唯一文件，文档却写 26），已删除重复项并新增「清单无重复」断言；清单哈希因此变为
`0d769c2e…`，fixture 主实验、指标与账本全部按新源码重新生成。

生产代码零改动；未修改 main，未创建 PR，未自动合并。

## 2. §12 十五问

### 1. S01–S06 是否全部解决？

全部解决。逐项证据：

| 编号 | 修正 | 验收 |
|---|---|---|
| S01 | 授权身份、剩余预算口径、单机排他锁 | I06、I10、I11、S01-03b |
| S02 | 逻辑任务状态机、原始回复先落盘、计划失败冻结 | I07、I08、I09、I13 |
| S03 | 源码清单、脏树拒绝、标注完整性、阶段路由 | I03、I12、I16、`runner.test.ts` |
| S04 | 金标权威分母、执行计数、引文资格接线、双轨有效性 | S04-02/04/06/08、I18 |
| S05 | D07 骰子独立性、D08 条件概率标签、D09 等价证明 | `dataset-fact-correction.md` |
| S06 | 真实 CLI + 本地模拟 Provider 的 I01–I18 | `integration-test-results.md` |

### 2. 同一授权能否被不同运行目录重复使用？

不能。授权绑定 `authorization_id`、`run_id`、规范化运行目录与账本目录；改任一项都会在
`STAGE_AUTHORIZED` 失败（I11），且失败发生在任何请求之前。

### 3. 两个进程同时执行时，实际 HTTP 请求数量是多少？

最多一次完整运行的量。`runner.test.ts` S01-03b 用两个真实子进程验证：账本唯一调用数
不超过 156；第二个进程要么被锁拒绝（退出码 2），要么在锁释放后读到已完成结果。
I10 用两个并发 `runExperiment` 得到同样结果。

### 4. 完成 50 次后恢复，是否在 156 次预算内完成剩余任务？

是。I06：第一次运行在 50 次调用后终止；恢复时门禁只申请 106 个剩余任务，
`50 + 106 = 156`，通过；最终 Provider 收到 156 次。

### 5. 请求已发出但回复未知时，是否重复调用？

不重复。I07：任务停留在 `request_issued`，恢复时冻结为 `request_outcome_unknown`，
不再请求；账本保留该调用并计费。

### 6. 回复已保存但结果未提交时，能否离线恢复？

能。I08：恢复时读取 `raw/` 中的原始回复，用同一解析函数离线重建结果，不发出新请求。

### 7. 计划首次失败后是否自动重新生成？

不会。I09：首次计划回复非法后状态冻结为 `invalid_plan`，该题 4 条 E2 记
`plan_unavailable`；第二次运行的计划请求数仍为 1。

### 8. 实际源码身份是否与授权一致？

一致且不可被环境变量覆盖。源码身份 = git commit + tree + 27 个依赖文件的清单哈希；
工作树有未提交改动时拒绝（仅回环地址的测试模式放宽脏树，清单哈希仍必须一致）。

### 9. 原始模型引文的资格统计是否真实接通？

接通。E2 的 `raw_quotes` 现在带 `qualified` 三态；资格率分母只算已判定项；
E1 显式标 `N/A`（null），不报 0%。fixture 实测：E2 82/82 通过，E1 48 条全部 N/A。

### 10. 缺失结果是否进入真实类别 FN？

进入。`computeMetrics` 以数据集的金标为权威，缺文件仍计入 support、FN 与分母。
48 条、每类 6 条缺失的实测：support 合计 48、macro-F1 0.6667、`complete: false`。

### 11. E1/E2 双轨有效性是否采用明确、统一口径？

是。`computeTrackValidity` 对两组使用同一定义与同一分母：`ordinary_track_valid`、
`diagnostic_track_valid`、`joint_assessment_valid`。E2 的普通失败会连带移除 verdict，
这一耦合在文档中如实登记。

### 12. 骰子独立性题目是否已经彻底修正？

是。candidate-3 的参考答案改为「不互斥但相互独立」，rubric 改为「正确判断相互独立」，
四条样本按新事实重新审核；A03 保留为「结果正确、信念仍错」的挑战样本。

### 13. candidate-3 是否仍保持待人工审核状态？

是。48 条 `annotation_status` 全为 `pending`，`annotation-records.jsonl` 为空文件。
盲审表与对照表已就绪。

### 14. 是否发生任何未经授权的外部模型调用？

没有。所有运行使用 fixture 或本地 127.0.0.1 模拟 Provider；测试凭证是假值；正式授权文件
保持 `pending`。

### 15. 是否已经具备进入真实模型预运行的技术条件？

技术条件具备：入口可信、数据事实已修正、预算与恢复受控、模拟 Provider 下全流程通过。
外部条件仍缺：人工标注、Provider/Model 确认、预运行与主实验预算批准。

## 3. 测试与工程验证

| 项 | 结果 |
|---|---|
| 实验脚本测试 | 11 文件 / 140 用例通过（`assets/test-logs/experiment-tests.txt`） |
| 定向生产测试 | 4 文件 / 142 用例通过 |
| 实验脚本类型检查 | 退出码 0 |
| `npm run build` | 成功 |
| `git diff --check` | 退出码 0 |
| 生产目录差异 | 0 行，十个生产文件逐一核对无改动 |
| fixture 主实验 | 48 案例 / 156 调用 / 全部 ok / `COMPLETE` |

## 4. 验收矩阵

`acceptance-matrix.md`：G01–G10 全部 PASS；外部条件（人工标注、数据集冻结、Provider/Model、
预运行预算、主实验预算）全部 BLOCKED。

## 5. 已知限制

见 `known-limitations.md`。要点：未执行真实模型；数据集仍是候选版本；单标注者的限制；
引文语义正确性未验证；E2 双轨耦合；重复性/出题/全链路阶段未实现（会以
`STAGE_NOT_IMPLEMENTED` 拒绝）。

## 6. 状态登记（§13）

```
E52_B2B3_R2_EXECUTION_QUALIFICATION_PASS

CALL_BUDGET_PROTECTION_PASS
INTERRUPTION_RECOVERY_PASS
SOURCE_BINDING_PASS
METRIC_INTEGRATION_PASS
QUOTE_QUALIFICATION_PASS
DUAL_TRACK_VALIDITY_PASS

CANDIDATE_3_FACT_CHECK_PASS
ANNOTATION_REVIEW_PACKAGE_READY
LIVE_ENTRY_INTEGRATION_PASS

HUMAN_ANNOTATION_PENDING
PROVIDER_CONFIGURATION_PENDING
PILOT_EXECUTION_APPROVAL_PENDING
MAIN_EXECUTION_APPROVAL_PENDING

EXTERNAL_REAL_MODEL_CALLS_ZERO
PRODUCTION_MECHANISM_UNCHANGED
B3_NOT_STARTED
```

以上状态仅表示研发方完成执行资格收口，不代表人工标注已确认，也不代表真实模型调用已获授权。

## 7. 下一步

```
ChatGPT 独立审查
→ 人工确认 48 条数据
→ 确认 Provider 与 Model
→ 单独批准 12 次预运行
→ 真实模型预运行
→ 冻结最终配置
→ 批准 156 次主实验
→ 正式 E0/E1/E2 对照
```

## 8. 交付提交

`assets/git/delivery.txt` 记录交付提交、实际实验源码 commit/tree 与清单哈希。该文件由交付
提交之后的一次记录提交写入，因此不包含在交付提交本身中。

## 9. 交付后修正（R2.1）

首次交付提交 `25f9b4b` 之后复核发现：`SOURCE_MANIFEST_FILES` 中 `scripts/b2b3/stages.ts`
出现两次，数组 28 项、唯一文件 27 个，而文档写「26 个实际依赖文件」。重复项不会让运行失败，
但让文件数失真，也可能掩盖同名文件的缺失。

修正（提交 `648a655`）：

- 删除重复项，清单为 27 个唯一文件；
- `runner.test.ts` 新增断言：`new Set(SOURCE_MANIFEST_FILES).size === SOURCE_MANIFEST_FILES.length`；
- 清单哈希由 `a6abb66f…` 变为 `0d769c2e…`；
- fixture 主实验按新源码重跑：48 案例 / 156 调用 / 全部 ok / `COMPLETE`，
  `run.json` 绑定新清单哈希；指标、混淆矩阵、引文统计、计划记录、账本全部重新生成；
- 实验测试 11 文件 / 140 用例（新增 1 条）、定向生产测试 4 文件 / 142 用例、类型检查、
  构建、`git diff --check` 全部通过；生产目录差异仍为 0。

`assets/artifact-manifest.txt` 同时改为完整清单（513 项，逐文件列出 `runs/`、`raw/`、`tasks/`
等此前只在文档里描述的产物），此前只列了 43 项摘要。
`delivery.txt` 的 `delivery_commit` 由随后的记录提交回填。
