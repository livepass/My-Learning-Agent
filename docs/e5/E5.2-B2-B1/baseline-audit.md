# E5.2-B2-B1 基线审计

## 1. 分支与提交

| 项 | 值 |
|---|---|
| 生产分支 | `feat/e52-b2-diagnostic-assessment` |
| 分支起点（research 设计提交） | `deab34e47c9562058413dd8be03d76f2324b4507` |
| 本轮实现前 HEAD | `deab34e47c9562058413dd8be03d76f2324b4507`（工作区另有未提交实现，见下） |
| 任务书给出的生产 main 基准 | `4c21b7e4777951f46935b4df03ce8595f17102de` |
| 当前本地 `main` | `19e16e41ddc067efccd96885e3355b4be66ecd4f` |
| 研究契约提交 | `deab34e`（`docs(learning): bind E5.2-B2A1-R1 evidence commit SHA`） |

原始输出：`assets/git/refs.txt`。

**差异说明（如实登记）**：任务书把生产 main 基准写作 `4c21b7e`，本仓库本地 `main` 当前指向 `19e16e4`，两者之间是 main 上后续合入的文档/画像提交（`f381144`、`fb42f37` 等），与本轮 `learning/` 代码无关。`4c21b7e` 仍是本分支的祖先（`git merge-base --is-ancestor` 成立）。本轮没有修改 `main`、没有建 PR、没有合并。

## 2. 实现前的代码事实

在写第一行代码之前，用源码确认了以下事实（都可在提交历史中复核）：

| 事实 | 位置 | 对设计的影响 |
|---|---|---|
| 普通出题只返回 `prompt/kind/reference_answer/rubric/hints`，其余字段一律拒绝 | `learning/question-generator.ts` `questionObject` | 专项计划提案必须是**唯一**可选的额外字段，且只对正式验证题开放 |
| 正式验证题由 B1 服务端权威目标驱动（`repair_target`） | `learning/question-service.ts` 第 6 步 | 计划只能由该目标派生，普通题不得生成计划 |
| 评分输出是闭集 schema，未知字段拒绝 | `learning/scoring.ts` `parseAssessmentCandidate` | `diagnostic_observations` 必须在同一闭集里扩展，不能放宽普通题 |
| 评估结果通过 `completeEvaluation` 单一写入路径落盘 | `learning/record-store.ts` | 诊断必须搭同一写入，不能新建第二个写入者 |
| 记录读取时逐题校验 | `learning/record-store.ts` `validateRecord` | 冻结计划必须在读取时也校验，否则损坏记录会被读成「没有计划」 |
| 公共尝试视图只投影白名单字段 | `learning/record-store.ts` `publicAttemptView` | 诊断对外只能是 `{verdict, learner_summary}` |
| `LearningEvidence.misconception_id` 只由证据适配器显式填写 | `learning/evidence-adapter.ts` | B2 诊断不得流入该字段（T12） |

## 3. 本轮允许与禁止

允许：诊断类型、计划运行时校验、证据资格、判定函数、出题契约与服务、评分 Prompt、评分输出解析、作答评估服务、诊断持久化、必要的公共 API 投影、最小诊断展示、测试与文档。

禁止且本轮**未触碰**：`repair-target.ts`、`misconception-identity.ts`、`evidence-adapter.ts`、`state-engine.ts`；B1 权威/教学邀请语义；普通 rubric 评分；掌握度/置信度/稳定性；误区状态机；推荐；B3 证据资格；自动推进 `repairing`/`resolved`；诊断置信度数值；整体 UI 重设计；`main`；PR。

`git diff --name-only` 中不含上述四个禁止文件（见 `assets/git/refs.txt`）。

## 4. 环境

- Node `v24.14.0`，Windows 11，8 核 / 16 GB。
- `vitest 3.2.4`，node 与 web 两个 project（`vitest.config.ts`）。
- 构建：根 `npm run build` = 后端 `tsc` + 前端 `tsc && vite build`。
