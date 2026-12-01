# E5.2-A 差距分析

分类：**缺陷** = 已确认行为与产品语义不一致；**机制缺失** = 能力不存在；**风险** = 可能出错但未复现；**已排除** = 核查后不成立；**暂不需要** = 本轮不建议实现。

| 问题 | 实际证据 | 根因 | 是否必须修复 | 建议阶段 |
|---|---|---|---|---|
| 正式 B2 证据无法关联具体误区 | `buildEvidenceFromAssessment` 无 `misconception_id` 参数；G0/G2 证据字段为 `N/A`；`applyEvidence` 恒 `false` | 题目、请求、attempt、assessment、adapter 五层都没有字段 | **必须** | E5.2-B |
| 验证练习题不针对具体误区 | 题目只有 `concept_id/concept_label/kind`；生成提示无误区描述；rubric 无“是否仍表现该误区”判据 | 教学上下文有误区描述，但未进入出题/评分 | **必须** | E5.2-B |
| `repairing` 后推荐降级为普通练习 | R02：`repairing` → `practice/fragile_evidence`；G1−G0 同样 | `projectLearnerKnowledge` 只把 `active` 视为误区；无 `repairing` 推荐规则 | **必须** | E5.2-B |
| 自动 `resolved` 不存在 | A14（两次合格 correct）、A15（transfer）仍 `repairing`；生产代码无赋值 | 状态引擎只实现 active/repairing | 否（需产品定义） | E5.2-C |
| `resolved/stale` 与 repairing 在推荐上无区别 | R03/R04 均为 `fragile_evidence` | 推荐只认 active | 否（生命周期未定义） | E5.2-C |
| 误区创建不要求正式证据 | `auto-profile` 从 `misconception_candidates` 创建，`evidence_ids=[trigger event]` | 设计为“模型观察候选”，无证据门槛 | 需产品确认 | E5.2-B 前对齐 |
| Agent `record_learning_evidence` 的 `misconception_id` 无服务端归属校验 | `createLearningEvidenceEvent` 直接写入；状态引擎找不到时静默忽略（A04/A05） | 只靠工具描述约束模型 | **建议修复**（安全边界） | E5.2-B 或独立小修 |
| 同一知识点多误区按描述生成 ID | `misc_${normalize(description)}`；改述会生成新 ID | 无稳定语义 ID | 否（可后续归并） | E5.2-C |
| **误区 ID 跨知识点/跨课程错误合并** | R2-Final ID02/ID03/ID08：不同 concept、不同 course 的同描述候选合并为 1 条，课程 B 作用域可见 0 条，课程 B 事件 ID 挂到课程 A 误区 | ID 只取描述前 24 字符，且查找不匹配 `concept_id` | **必须（前置门禁）** | E5.2-B 第 0 步 |
| 误区无 `course_id` | A06 只证明状态引擎按 `concept_id` 拒绝转换 | 课程由 `concept_id` 推导；**不代表服务端已做课程门禁** | 否（契约待 E5.2-B 验证） | E5.2-B |
| 关联合格正确证据会解除“误区阻塞” | A02/G1C：`misconception → fragile` | 状态语义把 repairing 当非活跃 | 是（与上条“推荐降级”同源） | E5.2-B |
| 低质量正确证据误解除 | G5：hint 2 仍 `active` | 质量门槛有效 | 否（已排除） | — |
| 人工状态被旧事件覆盖 | A17：seq 50 保持 resolved | `manual.status.at_seq` 有效 | 否（已排除） | — |
| 重复证据重复推进 | A18：第二次 `changed=false` | 证据 ID 去重 | 否（已排除） | — |
| correction 撤销 repairing | A19F：`repairing → active`，有效证据 `unknown` | correction 触发 full rebuild，重置派生状态后重放 | 否（机制正确） | — |
| 重建丢失误区状态 | A20-F1–F4：状态/证据/人工标记/推荐全部一致 | `commitProjection(mode:"full")` + `resetDerivedFields` | 否（已排除） | — |
| 重建重写无来源的 derived 掌握度 | A20-F5：0.56065 → 0.3043625，相对增益不变 | `resetDerivedFields` 对 `origin:"derived"` 一律重置为 0.05，与其注释“仅有账本来源才重置”不符 | 是（导入/种子画像风险，非误区链路） | E5.2-B 登记 |

---

## 1. 核心结论

真正阻断“误区修复闭环”的不是单点，而是三处叠加：

```text
① 题目没有目标误区（无法证明针对）
② 证据没有误区 ID（无法关联）
③ 推荐不认 repairing（关联后反而停止修复）
```

只修 ② 会让 G1 变成“repairing + 普通 fragile 练习”，仍然无法验证原误区；因此 E5.2-B 至少需要 ①+②+③ 的最小组合。

## 2. 不应在本阶段做的事

- 新增自动 `resolved` 阈值/证据数量/时间间隔（缺产品定义）；
- 建立新的误区识别模型；
- 修改掌握度、证据权重、推荐优先级；
- 用 Agent 工具替代正式 B2 证据通道。
