# 图 3：B2 建议链路（未实现）

```text
① 权威误区目标（已实现）
   LearningQuestion.repair_target
        │
        ▼
② 诊断要求构建（B2 新增）
   同一次生成调用内产出 MisconceptionDiagnosticPlan
        │
        ├─ correct_understanding_indicators[]
        ├─ misconception_indicators[]
        ├─ required_evidence[]（引用 indicator_id）
        ├─ structural_insufficient_conditions[]
        └─ semantic_insufficient_conditions[]
        │
        ▼
③ 针对性题目生成（已实现，不变）
   <<<MISCONCEPTION 块照旧
        │
        ▼
④ 题目 + 计划校验（B2 新增）
   validateDiagnosticPlan:
     - misconception_id === repair_target.misconception_id
     - 指标非空、id 唯一、字符集合法
     - required_evidence 引用有效
        │
        ▼
⑤ 冻结（已实现，扩展）
   commitQuestion → LearningQuestion{ repair_target, diagnostic_plan }
        │
        ▼
⑥ 作答（已实现）
   LearningAttempt{ answer, hints }
        │
        ▼
⑦ 评分 + 诊断（普通评分不变，诊断新增）
   buildScoringPrompt:
     <<<QUESTION / <<<RUBRIC / <<<REFERENCE_ANSWER / <<<STUDENT_ANSWER
     <<<DIAGNOSTIC_PLAN   ← 仅当 diagnostic_plan 存在
        │
        ▼
   一次 Provider 调用
        │
        ▼
   回复 = { result, feedback, criteria[] } + { judgments[] }
        │
        ├──────────────► validateAssessmentCandidate（现有，重算 result/score）
        │
        └──────────────► validateDiagnosis（新增）
                           - indicator_id 必须来自计划
                           - 引文必须是作答子串（verbatim）
                           - not_observed 不得带引文
                           - verdict 由服务端按 judgments 重算
        │
        ▼
⑧ 持久化（B2 新增）
   ValidatedLearningAssessment.diagnosis?:
     { verdict, judgments[], learner_summary, misconception_id, diagnostic_version }
   LearningAttempt.diagnoses[]（重评追加）
        │
        ▼
⑨ B3 接口（只定义形状，不接线）
   本轮：evidence-adapter.ts 零改动
   未来：B3 读 diagnosis → 资格判断 → 才允许附加 misconception_id
```

关键约束：

- 普通题（无 `repair_target`）：②④⑤⑦⑧ 全部跳过，评分 Prompt 逐字节不变。
- 历史题目（有目标无计划）：⑧ 输出 `verdict: "not_assessed"`。
- `verdict` 不参与 `score`，`score` 不参与 `verdict`。
