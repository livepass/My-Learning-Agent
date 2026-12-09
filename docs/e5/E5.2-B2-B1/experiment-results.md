# E5.2-B2-B1 确定性实验

脚本：`scripts/e52-b2b1-diagnostic-experiments.mts`
运行：`node_modules/.bin/tsx scripts/e52-b2b1-diagnostic-experiments.mts`
原始产物：`assets/`（152 个文件，含全量/定向/浏览器日志与截图，见文末清单）；汇总：`assets/summary.json`、`assets/journal.json`。

**性质声明**：Provider 是**确定性脚本 fixture**。这些实验证明接线、契约与决策表，
**不证明**真实模型的判定质量，也不构成教学效果证据。所有学习者数据都在
`mkdtemp` 临时目录中，运行结束后用 realpath 守卫删除；未使用任何真实学习者数据。

## 1. 契约层实验

### A01–A15：计划结构校验（`assets/contract-tests/A-plan-validation.json`）

15/15 通过。覆盖：基线合法、数组、不支持的版本、顶层/指标层未知字段、指标重复、
侧别与数组不一致、悬空引用、同组混合两侧、指标跨组、缺必要组、缺 signature 组、
正确指标不在任何组、指标数量超限、描述超长。

`assembleDiagnosticPlan` 的服务端身份：提案即便自带身份，输出仍是服务端写入的
`misc_v2_server_owned / q_server / 7 / application`。

### B01–B10：证据资格（`assets/contract-tests/B-evidence-qualification.json`）

10/10 通过。

| 编号 | 场景 | 结果 |
|---|---|---|
| B01 | 引文在作答中 | 接受，qualified |
| B02 | 引文不在作答中 | 接受，降级 not_observed |
| B03 | 引文超长 | 接受，降级 not_observed |
| B04 | semantic_paraphrase | 接受，weak |
| B05 | model_inference | 接受，weak |
| B06 | 模型声明 provenance | 拒绝 `MALFORMED_OUTPUT` |
| B07 | 模型声明 verdict | 拒绝 `VERDICT_MISMATCH` |
| B08 | 未知指标 | 拒绝 `UNKNOWN_INDICATOR` |
| B09 | 缺指标 | 拒绝 `MISSING_INDICATOR` |
| B10 | not_observed 带引文 | 拒绝 `NOT_OBSERVED_WITH_QUOTE` |

### C01–C12：判定阶梯（`assets/contract-tests/C-verdict-cases.json`）

12/12 通过，含 §6.4 矛盾保护（C07/C08/C09）。布尔空间 16 组合见
`assets/decision-tables/boolean-space.json`。

## 2. D：同一知识点上的两个误区身份

`assets/contract-tests/D-two-identities.json`；Provider 原始输入
`assets/provider-input/D-M1-*`、`D-M2-*`。

| 断言 | 结果 |
|---|---|
| 同一 `concept_id` | ✅ `concept_c0704dbc1612`（两个环境显式固定同一 concept） |
| 两个 `misconception_id` 不同 | ✅ `misc_v2_ba58…` vs `misc_v2_d902…` |
| 每份计划绑定自己的目标 | ✅ |
| 生成 Prompt 不同，M1 输入不含 M2 目标 | ✅ |
| 评分 Prompt 含各自 `<<<DIAGNOSTIC_PLAN`，且互不相同 | ✅ |
| 计划不可互换 | ✅ 交换 M2 观察给 M1 计划 → `UNKNOWN_INDICATOR` |

两个场景都产出 `misconception_present`，但由各自计划中的 signature 指标
（`m_recursive` vs `m_no_effect`）触发。

## 3. E：三个领域，各四例（`assets/contract-tests/E-cross-domain.json`）

| 案例 | 普通评分 | 专项诊断 |
|---|---|---|
| P_CORRECT（Python） | correct | correct_understanding |
| P_MISCONCEPTION（Python） | partial | misconception_present |
| P_PARTIAL（Python） | partial | partial_understanding |
| P_INSUFFICIENT（Python） | partial | insufficient_evidence |
| Q_CORRECT（概率） | correct | correct_understanding |
| Q_MISCONCEPTION（概率） | incorrect | misconception_present |
| Q_PARTIAL（概率） | partial | partial_understanding |
| Q_INSUFFICIENT（概率） | incorrect | insufficient_evidence |
| E_CORRECT（英语时态） | correct | correct_understanding |
| E_MISCONCEPTION（英语时态） | incorrect | misconception_present |
| E_PARTIAL（英语时态） | partial | correct_understanding |
| E_INSUFFICIENT（英语时态） | partial | partial_understanding |

计数：`correct_understanding 4 / misconception_present 3 / partial_understanding 3 /
insufficient_evidence 2`。

**E_PARTIAL 的说明（如实登记）**：该答案给出「have lived」与「过去到现在」两条
合格引文，因此两份必要组都满足、无矛盾 → `correct_understanding`；而普通评分
因第三项标准只部分满足给出 `partial`。两者**不同并不矛盾**：普通评分衡量答案
完整度，诊断只判断「这次作答是否支持该误区被取代」。这正是双轨设计要表达的差异，
不是缺陷。E_INSUFFICIENT 同理：只说「have lived」满足必要组，普通评分因缺理由
给 `partial`，诊断仍为 `partial_understanding`。

**这不是跨领域模型能力证据**：fixture 的观察是脚本给定的，只证明同一套生产路径
在三类内容上都能正确接线与判定。

## 4. 异常与恢复（`assets/http-tests/recovery.json`）

| 场景 | HTTP | attempt 阶段 | 诊断是否写入 |
|---|---|---|---|
| Provider 错误 | 502 `model_error` | `evaluation_failed` | 否 |
| 超时 | 503 `model_timeout` | `evaluation_failed` | 否 |
| 无法解析 | 422 `invalid_assessment` | `evaluation_failed` | 否 |
| 评估结构非法 | 422 `invalid_assessment` | `evaluation_failed` | 否 |
| 有计划但缺观察 | 422 `invalid_assessment` | `evaluation_failed` | 否 |
| 显式重试 | 502 → 200 | `evaluated` | 是（仅一条，原计划未变） |
| 重复请求 | 200 / 200 | `evaluated` | 第二次 0 次模型调用，重放 |
| 持久化失败 | `learning_read_only` | 停在 `evaluating` | 否 |
| 进程重启 | — | `evaluated` | 公共视图保留诊断 |

## 5. 历史兼容（`assets/http-tests/history.json`）

| 编号 | 场景 | 结果 |
|---|---|---|
| H01/H02 | 普通题（无计划） | 评估 200，`diagnosis: null` |
| H03 | 验证题（有计划） | 评估 200，带诊断 |
| H05 | `recoverState` 公共视图 | 带 `{verdict, learner_summary}` |
| H06 | 计划 `question_version` 与题目不一致 | 读取 `RECORD_CORRUPT` |
| H07 | 不支持的 `diagnostic_version` | 读取 `RECORD_CORRUPT` |

## 6. B3 隔离（`assets/evidence-events/T12-isolation.json`）

核心断言：**专项诊断不能直接推进误区状态**。

| 案例 | 诊断 | 证据 `misconception_id` | 证据是否有该字段 | 画像状态变化 |
|---|---|---|---|---|
| P_CORRECT | correct_understanding | 无 | false | 无 |
| P_MISCONCEPTION | misconception_present | 无 | false | 无 |
| P_PARTIAL | partial_understanding | 无 | false | 无 |
| P_INSUFFICIENT | insufficient_evidence | 无 | false | 无 |

四种结论都走完 `finalize`（200），`LearningEvidence` 均**不含** `misconception_id`
字段（`Object.prototype.hasOwnProperty` 为 false），画像误区状态保持 `active`。
`assessment.diagnosis.misconception_id` 只存在于诊断记录中，不流向证据适配器。

同时登记两条限制：

- 「生产提示曝光来源尚待核查」——`hint_level = 0` 只表示本次没有记录提示曝光，
  **不代表**独立完成。
- 本轮没有实现 B3 的证据资格，也没有任何自动推进 `repairing`/`resolved` 的路径。

## 7. 并发（`assets/concurrency/two-evaluations.json`）

同一 attempt 两个并发评估：状态 `[200, 409]`，第二次 `learning_conflict`，
模型调用 1 次，attempt 1 条，诊断 1 条。

## 8. Provider 调用计数

整个脚本 `provider_calls = 61`（`assets/summary.json`），包含 3 个领域 × 4 例、
D 的两次、恢复场景的失败与重试等。**每次评估仍然只有一次评分调用**；
「一次生成 + 一次评分」的默认预算未被突破。

## 9. 产物清单

`assets/` 共 152 个文件：

| 目录/文件 | 数量 | 内容 |
|---|---|---|
| `contract-tests/` | 5 | A/B/C/D/E 汇总 JSON |
| `decision-tables/` | 1 | 16 组合布尔空间 |
| `provider-input/` | 33 | 每次调用的完整 Prompt 与元数据 |
| `provider-output/` | 28 | 原始模型回复 |
| `question-snapshots/` | 14 | 冻结后的题目 + 计划 |
| `assessment-snapshots/` | 12 | 评估结果（含 diagnosis） |
| `attempt-snapshots/` | 12 | attempt 记录 |
| `evidence-events/` | 13 | 学习证据事件 + T12 隔离 |
| `profile-snapshots/` | 1 | T12 前后画像对比 |
| `http-tests/` | 2 | 恢复与历史兼容 |
| `concurrency/` | 1 | 并发评估 |
| `browser/` | 9 | `run.mjs`、日志、汇总、6 张截图 |
| `targeted-tests/` | 2 | 定向测试日志与退出码 |
| `full-suite/` | 6 | 三轮全量日志、退出码、单文件重跑 |
| `typecheck/` | 6 | 前后端 stdout/stderr/exit |
| `build/` | 2 | 构建日志与退出码 |
| `git/` | 3 | refs、diff、final-commits |
| `journal.json`、`summary.json` | 2 | 实验流水与汇总 |
