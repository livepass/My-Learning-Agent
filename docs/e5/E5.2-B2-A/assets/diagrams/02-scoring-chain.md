# 图 2：现有评分链与目标盲区

```text
LearningAttempt { answer, hints, question }
  │
  ▼
questionFor(record, question_id, question_version)      answer-service.ts:288
  │  取冻结题目（含 repair_target —— 但下一步不读它）
  ▼
buildScoringPrompt({ question, answer })                scoring.ts:68
  ┌────────────────────────────────────────────────────┐
  │ <<<QUESTION      prompt                            │
  │ <<<RUBRIC        criterion_id + description        │
  │ <<<REFERENCE_ANSWER                                │
  │ <<<STUDENT_ANSWER                                  │
  └────────────────────────────────────────────────────┘
  ※ 没有 <<<MISCONCEPTION，没有 <<<HINTS，没有计划
  ※ E04：M1 与 M2 环境 Prompt 逐字节相同（928 = 928）
  │
  ▼
Provider (maxTokens 2000)
  │
  ▼
parseAssessmentCandidate                                scoring.ts:112
  ┌────────────────────────────────────────────────────┐
  │ 允许的顶层键：result / feedback / unknown_reason /  │
  │              criteria                              │
  │ 额外键 → fail("模型输出包含不允许的字段")            │
  └────────────────────────────────────────────────────┘
  ※ E05：misconception_present / diagnosis / 指标键 全部 422
  │
  ▼
validateAssessmentCandidate                             contracts.ts:101
  ├─ rubric 完整性、判定闭合、explanation 上限
  ├─ 服务端重算 result（:118-120）
  ├─ 重算 score（:124-129）
  └─ hints: structuredClone(attempt.hints)（:133）
  │
  ▼
ValidatedLearningAssessment
  { result, score, feedback, unknown_reason?, criteria[], hints, model, assessed_at }
  ※ 无诊断字段
  │
  ▼
buildEvidenceFromAssessment                             evidence-adapter.ts:91
  { kind, result, score, hint_level, evaluator: "rubric", evaluator_confidence: 0.8 }
  ※ 不写 misconception_id（要求 6，:31）
  │
  ▼
applyEvidenceToLinkedMisconception                      state-engine.ts:264
  if (!evidence.misconception_id) return false;         :269
  │
  ▼
误区状态不变（本轮 19/19 用例）
```

三个断点：

1. **Prompt 断点**：`repair_target` 在内存里，但不进 Prompt。
2. **Schema 断点**：即便模型想说“这是 M1”，也没有字段可放。
3. **联动断点**：证据不带 id，状态机入口直接返回 false。
