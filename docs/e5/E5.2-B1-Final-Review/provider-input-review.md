# F04 具体误区进入实际生成器 — 独立审查

## 判定：PASS

独立脚本在真实 Provider HTTP 调用边界捕获请求体；结果 `assets/reproduction/http-results.json` 的 `Q` / `QModel`。

## 1. Q0/Q1/Q2 输入对照

固定同一课程、知识点、题型、Provider；只改变正式目标：

| 组 | 含 `## 本次针对性验证` | 含 M1 描述 | 含 M2 描述 | 结论 |
|---|---|---|---|---|
| Q0 普通出题 | 否 | 否 | 否 | PASS |
| Q1 M1 正式验证 | 是 | **是** | 否 | PASS |
| Q2 M2 正式验证 | 是 | 否 | **是** | PASS |

`q1_differs_q2: true`，证明两组实际生成条件不同，不是同一普通题事后贴标签。

## 2. 模型输出权威性

| 场景 | 实际结果 | 结论 |
|---|---|---|
| Provider 在题目 JSON 顶层注入 `misconception_id: M2` | 422 `invalid_output`，`questions_after_inject: 0` | PASS（拒绝，不冻结错误目标） |
| Provider 在 `reference_answer` 文本中提及 M2 | 生成 200；冻结目标仍为 M1 | PASS（模型文本不能替换服务端目标） |

## 3. 代码位置

- `learning/question-generator.ts`：`buildQuestionPrompt()` 的 `misconception` 参数与 `## 本次针对性验证` 块；`generateQuestion()` 透传。
- `learning/question-service.ts`：只从 gate 的 `repairTarget` 构造上下文；`commitQuestion` 保存服务端快照。
- `server/routes/sessions.ts`：正式验证题的 `concept_label` 使用服务端 L1 `concept_name`，客户端自由文本不能进入"知识点"行。
- `learning/record-store.ts`：题目 `repair_target` 来自服务端对象，模型输出不能覆盖。

## 4. 修复前后对照

父提交独立复现：普通/M1/M2 三组 Provider 输入完全相同，均不含误区描述（`m1_equals_m2: true`, `m1_equals_plain: true`）。修复后：三组有明确差异。

## 5. 边界

本轮只证明目标真实参与生成、服务端目标不可被模型替换；不证明题目的教育学诊断能力、评分准确性或误区是否真正修复（属于 B2/B3/C）。
