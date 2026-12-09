# 判定阶梯（文本图）

```text
                    ┌─────────────────────────────┐
                    │  输入：plan, question,      │
                    │  attempt, model.judgments   │
                    └──────────────┬──────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │ R1  输入与证据有效性        │
                    │  · 无计划 → not_assessed    │
                    │  · 计划非法 → reject        │
                    │  · 题目/版本/题型不符 → reject │
                    │  · attempt 不符 → reject    │
                    │  · 权威 id 不符 → reject    │
                    │  · 输出结构非法 → reject    │
                    │  · 引文越权 → reject        │
                    │  · 作答为空 → insufficient  │
                    └──────────────┬──────────────┘
                                   │ 通过
                    ┌──────────────▼──────────────┐
                    │ 资格化 qualifyJudgments     │
                    │  verbatim + 子串命中 → qualified │
                    │  paraphrase / inference → weak   │
                    │  not_observed → none        │
                    │  引文缺失/超长 → 降级 none  │
                    └──────────────┬──────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │ derive：三个布尔量          │
                    │  signature_satisfied        │
                    │  all_required_satisfied     │
                    │  positive_progress          │
                    └──────────────┬──────────────┘
                                   │
              ┌────────────────────┼────────────────────┐
              │ S                  │ ¬S ∧ R             │
              ▼                    ▼                    │
     ┌─────────────────┐  ┌──────────────────────┐     │
     │R2 misconception │  │R3 correct_understand │     │
     │   _present      │  │   ing                │     │
     └─────────────────┘  └──────────────────────┘     │
                                   │ ¬S ∧ ¬R            │
                                   ▼                    │
                        ┌──────────────────────┐        │
                        │ P → R4 partial       │        │
                        │ ¬P → R5 insufficient │        │
                        └──────────────────────┘        │
```

R2 优先于 R3：`S` 为真时直接返回，不看 `R`。这是“正确结论 + 错误解释”判 `misconception_present` 的结构保证。
