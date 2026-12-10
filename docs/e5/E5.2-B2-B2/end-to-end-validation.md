# 端到端链路（真实服务）

原始数据：`apps/learning-agent/src/server.e52-b2b2-e2e.test.ts`（6 例，真实子进程 +
真实 HTTP + 确定性 Provider）；`assets/end-to-end/*.json`（每个结论一次完整
`生成 → 作答 → 评分 → 记录` 周期，含 L1 画像前后快照）。

## 1. HTTP 全链路（e2e 套件）

| 步骤 | 请求 | 断言 |
|---|---|---|
| 教学 | `POST /api/chat/stream` + `learning_action` | 产生 teaching offer |
| 邀请 | `GET /api/sessions/:id/learning/repair-target` | `misconception_id` / 描述来自服务端 |
| 接受 | `POST .../repair-target` | 写入 `pending_repair_target` |
| 出题 | `POST .../questions/generate` `intent=misconception_verification` | 题目带 `verification`，**公开响应不含 `diagnostic_plan`** |
| 冻结 | 读记录 | `questions[0].diagnostic_plan` 绑定 `misconception_id`、描述快照、`question_id`、`question_kind` |
| 作答 | `POST .../attempts` | `attempt.question` 与 `questions[0]` 计划相同 |
| 评分 | `POST .../attempts/:id/evaluate` | 普通 `correct` + 诊断 `correct_understanding`，公开诊断键恰为 `["learner_summary","verdict"]` |
| 记录 | `POST .../attempts/:id/finalize` | 证据无 `misconception_id`，误区仍 `active` |
| 重放 | 再次 evaluate | `replayed === true`，无第二次评分调用 |
| 隔离 | 第二个会话（普通题） | 无 `verification`、无 `diagnosis` |
| 误区 | 第三个会话（误区作答） | 普通 `incorrect` + `misconception_present`，目标仍 `active` |

公开状态 JSON 序列化后不含 `answer_sha256`、`c_assign`、`diagnostic_plan`。

## 2. 四种结论的完整周期

`assets/end-to-end/verdicts.json`：

| 结论 | evaluate 后 | finalize 后 | 证据含 `misconception_id` | 误区状态 |
|---|---|---|---|---|
| `correct_understanding` | `evaluated` | `completed` | 否 | `active → active` |
| `partial_understanding` | `evaluated` | `completed` | 否 | `active → active` |
| `misconception_present` | `evaluated` | `completed` | 否 | `active → active` |
| `insufficient_evidence` | `evaluated` | `completed` | 否 | `active → active` |

证据 `kind` 始终是题目类型（`application`），不是诊断结论。

## 3. 双轨组合

`assets/http-tests/dual-track.json`（7 组，全部 PASS）：

| 普通结果 | 诊断 | 评分 |
|---|---|---|
| correct | correct_understanding | 1 |
| correct | misconception_present | 1 |
| correct | insufficient_evidence | 1 |
| partial | correct_understanding | 0.5 |
| partial | partial_understanding | 0.5 |
| incorrect | misconception_present | 0 |
| incorrect | insufficient_evidence | 0 |

普通分与诊断结论互不影响：同一份评分回复可以出现 `correct` + `misconception_present`。

## 4. Provider 调用

`assets/http-tests/provider-counts.json`：

| 场景 | 生成 | 评分 |
|---|---|---|
| 正常周期 | 1 | 1 |
| 重放 | 0 | 0 |

每份评估恰好一次评分调用；重放不调用。

## 5. 未手写最终记录

最终评分记录、诊断、证据全部由 `commitQuestion` / `completeEvaluation` /
`finalizeAttempt` 写入；脚本只读取产物并计数。
