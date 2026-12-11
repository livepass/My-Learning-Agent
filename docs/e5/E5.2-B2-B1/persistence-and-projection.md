# E5.2-B2-B1 持久化与公共投影

## 1. 单一写入路径

诊断只通过既有的 `completeEvaluation` 写入：

```
learning/answer-service.ts  evaluateAttempt()
  → 校验普通评分（validateAssessmentCandidate）
  → 若题目有冻结计划：validateDiagnosis(attempt, answerSha256, candidate.diagnostic_observations)
  → learningRecordStore.completeEvaluation(sessionId, attemptId, { progress: { stage: "evaluated", assessment } })
```

`assessment` 中带 `diagnosis`，随同一次记录写入落盘。**没有**第二个写入者、
没有平行 sidecar、没有单独的诊断文件。

失败时走既有 `failEvaluation`（`evaluation_failed`），不写任何部分诊断。

## 2. 持久化字段（§T08）

`ValidatedLearningAssessment.diagnosis: MisconceptionDiagnosis`

| 字段 | 来源 | 说明 |
|---|---|---|
| `diagnostic_version` | 冻结计划 | `"d1"` |
| `misconception_id` | 冻结计划 | 服务端目标身份 |
| `question_id` / `question_version` | 作答绑定的题目 | 与 `attempt` 一致 |
| `attempt_id` | 作答 | 与 `attempt` 一致 |
| `answer_sha256` | 服务端 `createHash("sha256")` | 绑定已保存的作答 |
| `verdict` | 服务端推导 | 见决策表 |
| `judgments` | 资格化后的观察 | 含 `provenance` / `qualification` |
| `basis` | 服务端推导 | 含 `satisfied_groups` / `unsatisfied_required_groups` / `positive_sources` / `conflict_groups` / `material_conflict` |
| `learner_summary` | 服务端固定措辞 | `diagnosisSummaryFor` |

## 3. 重试、幂等与重放

| 场景 | 行为 | 证据 |
|---|---|---|
| 显式重试（`retry: true`） | 使用**原冻结题目与计划**重新评分；不新增 attempt | `recovery.json` R-RETRY：`attempt_count: 1`，`plan_still_frozen: true` |
| 重复评估请求 | 第二次是幂等重放，**不调用模型** | `recovery.json` R-DUPLICATE：`model_calls_first: 1`，`model_calls_second: 0` |
| 两个并发评估 | 一个成功、一个 409 冲突；模型只调用一次；诊断只写一条 | `assets/concurrency/two-evaluations.json` |
| 进程重启 | 新 store 读取同一记录，公共视图仍带诊断 | `recovery.json` R-RESTART |
| 持久化失败 | 返回 `learning_read_only`，attempt 停在 `evaluating`（可恢复），无部分诊断 | `recovery.json` R-PERSIST |

诊断历史不会重复：诊断只存在于 attempt 的 `progress.assessment` 中，重试是就地
覆盖同一条 attempt 的评估，而不是追加。

## 4. 公共投影

`PublicAttemptView.diagnosis = { verdict, learner_summary }`
（`record-store.ts` `publicAttemptView`）。

不对外暴露：指标 id、证据组结构、`positive_sources`、`conflict_groups`、
`answer_sha256`、原始 `judgments`。验证：
`diagnostic-assessment.test.ts`「exposes only verdict and wording in the public attempt view」
断言序列化后的状态不含 `c_assign`、`answer_sha256`、`positive_sources`。

## 5. HTTP 投影

`POST /api/sessions/:id/learning/attempts/:attemptId/evaluate`：

```jsonc
{
  "replayed": false,
  "pending_action": "publish_saved_evidence",
  "assessment": { "result": "correct", "score": 1, "feedback": "…", "criteria": [ … ] },
  "diagnosis": { "verdict": "correct_understanding", "learner_summary": "本次回答提供了支持正确理解的证据。" },
  "checkpoint": { … }
}
```

诊断是 `assessment` 的**兄弟字段**，不是它的子字段——这正是「两个独立评估维度」
在传输层的表达。前端 `learning-store.ts` 的 `assessment` 与 `diagnosis` 两个 getter
使用完全相同的绑定校验（会话、题目 id/version、attempt id）。

## 6. 记录读取校验

`validateRecord` 对每个题目：

- 有 `diagnostic_plan` 时用 `validateDiagnosticPlan` 校验结构；
- 计划 `question_id`/`question_version` 必须与题目一致；
- 计划 `misconception_id` 必须与题目 `repair_target.misconception_id` 一致；
- 不支持的 `diagnostic_version` → `RECORD_CORRUPT`，不会读成「没有计划」。

历史兼容实验见 `history-and-compatibility.md`（H06/H07）。

## 7. 前端绑定

- `PracticePage` 的 `shownDiagnosis = currentAttempt?.diagnosis ?? learning.diagnosis`，
  与 `shownAssessment` 使用同一绑定规则（当前会话、当前题目）。
- `PracticeDiagnosis` 在无诊断或 `not_assessed` 时返回 `null`，不渲染空块。
- 普通反馈块与诊断块是两个独立 `<section>`，各自有标题与语义。

浏览器证据：`assets/browser/browser-summary.json`（14/14）。
