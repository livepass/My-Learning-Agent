# E5.2-B2-B1 与 B3 的隔离

## 1. 边界

`correct_understanding ≠ resolved`。

B2-B1 只回答「这次作答支持什么」。B3 才回答「这份证据是否足以改变误区状态」。
本轮**没有**实现 B3 的证据资格、权重、阈值或自动推进。

## 2. 代码层面的隔离

诊断记录里的 `misconception_id` 只存在于
`ValidatedLearningAssessment.diagnosis`，其消费方只有：

- `record-store.ts` 的 `publicAttemptView`（投影 `{verdict, learner_summary}`）；
- `server/routes/sessions.ts` 的 evaluate 响应（同上）。

证据路径完全独立：

```
finalizeAttempt → buildEvidenceFromAssessment(attempt, learnerId, now)
  → 只读取 attempt.question.concept_id / kind / hints / assessment.result / score
  → evidence.misconception_id 由该函数显式决定（既有代码，本轮未改）
  → applyEvidenceToLinkedMisconception 需要 evidence.misconception_id 才推进状态
```

`evidence-adapter.ts` 与 `state-engine.ts` 本轮**未改动**（`assets/git/refs.txt`）。

## 3. 受控实验（`assets/evidence-events/T12-isolation.json`）

同一生产路径、四种诊断结论，每种都完整走完 `finalize`：

| 案例 | verdict | 证据有 `misconception_id` 字段 | 画像误区状态 |
|---|---|---|---|
| P_CORRECT | correct_understanding | 否 | 不变（active） |
| P_MISCONCEPTION | misconception_present | 否 | 不变（active） |
| P_PARTIAL | partial_understanding | 否 | 不变（active） |
| P_INSUFFICIENT | insufficient_evidence | 否 | 不变（active） |

`any_evidence_misconception_id: false`、`any_profile_change: false`。

**核心断言**：专项诊断不能直接推进误区状态。即使诊断为
`correct_understanding`，误区也不会变成 `repairing` 或 `resolved`。

## 4. 如实登记的限制

1. **生产提示曝光来源尚待核查。** `hint_level = 0` 只表示本次没有记录提示曝光，
   不代表学习者独立完成。本轮没有实现提示曝光的记录来源，也没有把
   `hint_level = 0` 当作独立完成的证明。
2. 本轮没有实现 B3 的证据资格，也没有任何「多份诊断累积后自动改变状态」的逻辑。
3. 诊断的 `verdict` 不是掌握度，不参与 `mastery` / `confidence` / `stability` 计算。

## 5. 对后续 B3 的接口约束

B3 若要用诊断证据，必须：

- 读取 attempt 中的 `diagnosis`（含 `answer_sha256` 与 `judgments`）作为**输入**，
  而不是从 UI 文本或模型自述推断；
- 自行决定证据资格与阈值，不得把 B2 的 `verdict` 直接当作状态转移；
- 保持 `LearningEvidence.misconception_id` 的唯一写入路径，不新增平行写入。
