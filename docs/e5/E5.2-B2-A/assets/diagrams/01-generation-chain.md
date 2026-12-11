# 图 1：现有生成链与诊断信息丢失点

```text
LearnerProfile (L1)
  │  misconceptions[] {misconception_id, concept_id, description, status}
  │
  ├─(E1)────────────────────────────────────────────────────────────────────┐
  ▼                                                                          │
TrustedMisconceptionTarget / MisconceptionRepairOffer                        │
  (repair-target.ts:98 resolveRepairTarget)                                  │
  │  misconception_id / concept_id / course_id / description / profile_version
  │                                                                          │
  ├─(E2)──────────────────────────┐                                          │
  ▼                               ▼                                          │
TeachingOffer               PendingRepairTarget (record.pending_repair_target)│
(chat 教学轮)                      │                                          │
  │                               │                                          │
  │                               ├─(E2)──────────────────────────────────────┤
  ▼                               ▼                                          │
TeachingVerificationOffer     QuestionGenerationRequest                     │
  │                               │  intent: misconception_verification      │
  │                               │  + repairTarget (server resolved)        │
  │                               ▼                                          │
  │                          buildQuestionPrompt                             │
  │                          (question-generator.ts)                         │
  │                          ┌───────────────────────────────┐               │
  │                          │ <<<MISCONCEPTION              │  ← 误区在这里  │
  │                          │ <description>                 │    进入 Prompt │
  │                          │ MISCONCEPTION>>>              │               │
  │                          │ 验证目标: <常量字符串>          │               │
  │                          └───────────────────────────────┘               │
  │                               │                                          │
  │                               ▼                                          │
  │                          Provider (maxTokens 4096)                       │
  │                               │                                          │
  │                               ▼                                          │
  │                          parseGeneratedQuestion                          │
  │                          {prompt, kind, reference_answer, rubric, hints} │
  │                          ※ 无任何诊断字段；误区不进输出                    │
  │                               │                                          │
  │                               ▼                                          │
  │                          revalidateRepairTarget                          │
  │                               │                                          │
  │                               ▼                                          │
  │                          commitQuestion (record-store.ts:856)            │
  │                               │                                          │
  │                               ▼                                          │
  │                          LearningQuestion { ..., repair_target }          │
  │                               │                                          │
  └───────────────────────────────┴──────────────────────────────────────────┘
                                  │
                                  ▼
                        ┌──────────────────┐
                        │  信息丢失点      │
                        │  评分 Prompt 不再 │
                        │  读取 repair_    │
                        │  target          │
                        └──────────────────┘
```

标注：E1/E2 见 `information-flow-design.md` §1。`<<<MISCONCEPTION` 块只影响题目“写成什么样”，不影响评分“判什么”。
