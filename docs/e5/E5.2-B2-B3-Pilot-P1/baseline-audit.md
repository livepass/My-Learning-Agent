# P1 基线审计

## 1. Git 基线

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` |
| 研发分支 | `feat/e52-b2-diagnostic-assessment` |
| 开始任务时本地 HEAD | `ceea665`（`chore(learning): refresh the pilot artifact manifest`） |
| 远程研发分支 HEAD | `ceea6659b2db6523bb73b2b49e073babf4dfa337`（与任务书一致） |
| 远程 main | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb`（与任务书一致，未修改） |
| 工作树 | 开始时 clean |

开始任务前已 `git fetch origin --prune`，远程研发分支与 main 均无新提交，无重复已完成的工作。

## 2. 输入数据核对

| 文件 | 预期 | 实测 |
|---|---|---|
| `candidate-3.jsonl` SHA256 | `9b3586e3…11d` | `9b3586e333a2d683d27a70288662cd11b9800e2dc1ba0f5d6989e6ab508bc11d` ✓ |
| `human-review-pack.jsonl` 行数 | 48 | 48 ✓ |
| `blind-key.jsonl` 行数 | 48 | 48 ✓ |

`blind-key.jsonl` 的 48 个 `blind_id` 映射到 48 个唯一 `case_id`；`human-review-pack.jsonl` 中每个 `blind_id` 的题目、参考答案、学生作答、目标误区描述、领域、概念与 rubric 与 `candidate-3.jsonl` 对应行逐字段一致（由 `scripts/e52-b2b3-p1-annotations.mts` 校验，不一致即拒绝导入）。

## 3. 已有实现盘点（复用，不重写）

| 文件 | 本轮用途 | 是否修改 |
|---|---|---|
| `scripts/e52-b2b3-gold-freeze.mts` | 金标冻结 | 修改（见 §4） |
| `scripts/e52-b2b3-pilot-preflight.mts` | 预检 | 修改（配置来源） |
| `scripts/e52-b2b3-experiment.mts` | CLI 入口 | 小改（`--cost-verification`） |
| `scripts/b2b3/runner.ts` | 实验编排 | 修改（配置、提示、响应哈希） |
| `scripts/b2b3/arms.ts` | 三组评分 | 修改（提示快照） |
| `scripts/b2b3/authorization.ts` | 执行门禁 | 修改（费用绑定、阶段上限、Pilot 标签限定） |
| `scripts/b2b3/integrity.ts` / `response.ts` / `tasks.ts` | 证据完整性 | 修改（完整响应哈希） |
| `scripts/b2b3/source-manifest.ts` | 源码清单 | 修改（新增 4 个 P1 脚本、config.ts） |
| `scripts/b2b3/plan-freeze.ts` / `accounting.ts` / `ledger.ts` / `lock.ts` / `run-state.ts` / `quotes.ts` / `metrics.ts` / `dataset-validation.ts` / `stages.ts` / `args.ts` / `hash.ts` / `json.ts` | — | 未修改 |

新增（P1 专用，不替换已有实现）：

```
scripts/e52-b2b3-p1-annotations.mts      人工标注导入
scripts/e52-b2b3-p1-rubric-revisions.mts rubric 修订
scripts/e52-b2b3-p1-rubric-check.mts     生产评分规则复核
scripts/e52-b2b3-p1-cost.mts             保守费用估算
scripts/b2b3/config.ts                   唯一执行配置
scripts/b2b3/__tests__/p1.test.ts        F01–F09
```

## 4. 已确认的缺陷（独立审查结论 + 本轮复核）

| 编号 | 缺陷 | 证据位置 | 本轮处理 |
|---|---|---|---|
| A1 | 冻结脚本在数据校验失败后仍写 `gold-v1` 并登记 `FORMAL_DATASET_FROZEN` | 旧 `e52-b2b3-gold-freeze.mts` 无 `validation.errors` 拦截 | 已修正：校验错误即拒绝 |
| A2 | 冻结脚本无 `--candidate`/`--annotations` 参数，路径写死到 R2 | 旧脚本常量 | 已修正：参数化 + 候选哈希校验 |
| A3 | 冻结脚本会覆盖已冻结数据 | 旧脚本无条件 `writeFile` | 已修正：已存在即拒绝（`--replace` 才覆盖，P1 不传） |
| A4 | 人工标签改变后仍保留候选解释/证据 | 旧脚本只改 `gold_diagnosis`/`gold_ordinary_result` | 已修正：证据、解释、属性从标注记录取 |
| A5 | rubric 修订无统一应用机制 | 旧脚本无 | 已新增：按题目应用，四条必须一致 |
| B1 | 预检读 `proposed` 块，runner 读顶层 | `e52-b2b3-pilot-preflight.mts` vs `runner.ts` | 已修正：统一 `pilot-execution-config.json` |
| B2 | `--cost-limit-verified` 只是布尔声明 | `runner.ts` 传入 `costLimitVerified` | 已修正：绑定费用核验文档哈希与上限 |
| B3 | `--pilot-reference-labels` 可被 main 使用 | `authorization.ts` 只检查标签来源 | 已修正：非 pilot 阶段直接拒绝 |
| B4 | 完整响应只校验原始文本哈希 | `integrity.ts` `checkResponse` | 已修正：完整记录哈希 + 逻辑任务身份 |
| B5 | 提示辅助样本的提示未进入实验评分链路 | `runner.ts` `hints: []`、`arms.ts` 硬编码 `hint_level: 0` | 已修正：三组同一提示块 + 快照层级 |

## 5. 未修改项（遵守禁止事项）

- 生产诊断机制、生产 Prompt、普通评分算法、B1 权威误区机制：零改动。
- 12 道题、48 条样本、6 个目标误区、3 个领域：未增删。
- 历史实验原始证据（R1/R2/Pilot 目录）：未覆盖。
- main：未修改，未创建 PR，未自动合并。
