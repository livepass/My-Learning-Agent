# E5.2-A-Final 严格对照实验（G0C / G1C）

目的：在**完全相同的证据质量**下，只改变“是否关联具体误区”，确认误区状态与推荐是否因此不同。

脚本：`apps/learning-agent/src/e52-a-final-verification.test.ts`（`G0C/G1C` 组）
日志：`assets/final-test-logs/final-verification-final.txt`
数据：`assets/controlled-comparison/G0C-G1C.json`

---

## 1. 原 G0/G1 的控制变量问题

原实验（保留，未覆盖）：

| 条件 | G0 | G1 | 是否一致 |
|---|---|---|---|
| 证据来源 | `buildEvidenceFromAssessment` | `createLearningEvidenceEvent` | 否（不同构造器） |
| `evaluator_confidence` | 0.8（adapter 常量） | 0.9 | **否** |
| 证据 ID | 各自生成 | 各自生成 | 否 |
| 关联 | 无 | M1 | 唯一预期变量 |

因此“G1 变成 repairing”可以解释为置信度更高，而不是关联导致。原结论需要重做。

## 2. 新对照设计

```text
base = buildEvidenceFromAssessment(attempt())        // 真实 B2 适配器
G0C  = structuredClone(base)                          // 原样
G1C  = structuredClone(base); evidence.misconception_id = "M1"
```

- 同一 `evidence_id`、同一 kind/hint/result/score/evaluator/confidence；
- 同一初始画像（M1 `active`，`concept_a` mastery 0.4）；
- 同一投影与推荐函数；
- 唯一差异：`evidence.misconception_id`。

## 3. 实际结果

| 指标 | G0C | G1C | 是否相同 |
|---|---|---|---|
| `misconception_id` | `N/A`（`undefined`） | `M1` | **唯一差异** |
| `evidence_id` | `evd_f736fe62` | `evd_f736fe62` | 是 |
| `evidence_kind` | `application` | `application` | 是 |
| `evidence_weight` | **0.68** | **0.68** | 是 |
| `hint_level` | 0 | 0 | 是 |
| `result` | `correct` | `correct` | 是 |
| `score` | 1 | 1 | 是 |
| `evaluator` | `rubric` | `rubric` | 是 |
| `evaluator_confidence` | 0.8 | 0.8 | 是 |
| `applyEvidence…changed` | `false` | `true` | 否（预期） |
| M1 `status` | `active` | `repairing` | 否（预期） |
| M1 `evidence_ids` | `[]` | `["evd_f736fe62"]` | 否（预期） |
| `state_label` | `misconception` | `fragile` | 否（预期） |
| `mastery` | 0.5428 | 0.5428 | 是 |
| `confidence` | 0.5 | 0.5 | 是 |
| 推荐 | `learn / active_misconception` | `practice / fragile_evidence` | 否（预期） |

`evidence_weight = 0.68` 由真实 `evidenceWeight()` 计算：`application 0.85 × hint0 1.0 × confidence 0.8 × spacing 1.0（无 delay）= 0.68`；两组完全相同，未手工假设。

## 4. 结论与适用范围

1. 在单变量条件下，**关联具体误区确实改变状态与推荐**：M1 进入 `repairing`，知识点从 `misconception` 降为 `fragile`，推荐从“针对活跃误区教学”变成“普通脆弱练习”。
2. 这同时复现了 E5.1-R2-Final 观察到的“修复开始后停止安排修复验证”——`repairing` 没有被推荐层当作需要继续验证的状态。
3. 本实验仍属**适配器 + 状态机制**层级：
   - 未起真实服务、未走 B2 HTTP 出题/评分链路；
   - 评分由夹具给定，不代表 rubric 对误区的判别；
   - 不证明“题目真的针对该误区”。
4. 结论不能外推为“生产已经支持误区关联”：正式路径仍然没有 `misconception_id`（G0C 即证据）。

## 5. 与 E5.2-A 原结论的关系

| 原结论 | 状态 |
|---|---|
| 无 `misconception_id` 不会触发误区转换 | 成立（G0C） |
| 关联后进入 `repairing` | 成立，且已排除置信度干扰（G1C） |
| `repairing` 后推荐降级为普通练习 | 成立（G1C 的 `practice/fragile_evidence`） |
| “G1 与 G0 的差异来自关联” | 原实验不足以支持，现由 G0C/G1C 支持 |
