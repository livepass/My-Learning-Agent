# E5.2-B0-Closure：有效证据与历史来源验证（C03）

本文件记录「普通证据不冒充具体误区来源」「correction 后读有效结果」「未知来源不循环自证」三类结论。
原始日志：`assets/before-fix/`、`assets/after-fix/`。

---

## 1. 修复前复现（父提交 acfdf84）

```
R03  evidenceConcept=concept_a  evidenceMisconceptionId=null  trust=trusted       refKinds=[evd_…:evidence]
R04  rawEventEvidence=[evd_…:correct]  effectiveResult=unknown  trustBefore=trusted  trustAfter=trusted
R06  trustBeforeLink=provenance_unknown  linkAccepted=true  trustAfterLink=trusted
     requireTrustedStillRejected=false
```

三个问题各自独立：

- **R03**：一条没有 `misconception_id` 的普通学习证据，只要知识点相同就被计为可信来源
  （旧代码的判断是「知识点不同 **或** 关联了别的误区才算冲突」）。
- **R04**：来源追溯读的是原始事件里的 `evidence.result`，没有经过 `buildEffectiveEvidence()`，
  因此 correction 之后仍然按原始结果叙述历史（虽然本例中来源结论未变）。
- **R06**：来源未知的记录通过 Agent `allow_unknown` 写入一条关联证据后，
  下一次评估直接变成 `trusted`，`require_trusted` 也随之放行 —— 完整闭环的循环自证。

## 2. 修复后的引用分类

`assessMisconceptionProvenance()` 对 `misconception.evidence_ids` 的每条引用分类，
只有 `proof` 引用能支撑 `trusted`：

| 引用 | kind | proof | 说明 |
| --- | --- | --- | --- |
| 目标知识点下的候选事件，且是该记录的首条引用 | `candidate` | ✔ | 记录由这次观察创建，是它的身份出生证 |
| 同一描述、但不是首条引用的候选事件 | `candidate` | ✘ | 后续观察不追认身份 |
| 带 `learning_attempt` 且关联本目标的证据 | `evidence` | ✔ | 服务端 attempt 溯源，模型无法伪造 |
| 关联本目标但没有 attempt 溯源（Agent 声明） | `asserted` | ✘ | 声明不是证明 |
| 同知识点的普通学习证据 | `unverified` | ✘ | 没有指向任何具体误区 |
| 关联其他误区 / 其他知识点 | `foreign` | ✘ | 直接 `provenance_conflict` |
| 账本中不存在 | `missing` | ✘ | 无法核验 |

判定：冲突优先 → 有证明引用则 `trusted` → 否则 `provenance_unknown`。

## 3. 修复后结果

```
R03  trust=provenance_unknown   refKinds=[evd_…:unverified]
R04  effectiveResult=unknown  effectiveConcept=concept_a  effectiveMisconceptionId=misc_link
     trustBefore=provenance_unknown  trustAfter=provenance_unknown  refKinds=[evd_…:asserted]
R06  trustBeforeLink=provenance_unknown  linkAccepted=true
     trustAfterLink=provenance_unknown   refKinds=[evd_…:asserted]   requireTrustedStillRejected=true
```

R06 的关键点：关联**仍然被允许**（`allow_unknown` 的产品语义不变，Agent 可以继续记录修复检查），
但它不再改变来源结论；`require_trusted` 依然拒绝。

## 4. 两层事实的区分

```
原始账本事实    events[i].evidence.result = "correct"      （永不改写）
有效证据视图    buildEffectiveEvidence(events).result = "unknown"  （correction 之后）
身份归属        concept_id / misconception_id 由 correction 原样继承，不受结果修改影响
```

- `MisconceptionProvenanceRef.effective_result` 与 `.corrected` 取自有效视图，用于来源审计；
- 来源追溯用 `buildEffectiveEvidence()` 构建证据索引（复用同一套 correction 逻辑，
  `seq` 缺失时按数组顺序排序，`corrections.ts` 中已注明）；
- correction 只影响学习结果，不改变历史身份归属（P10）：修 before/after 的引用 id 集合完全一致。

`buildEffectiveEvidence` 的入参因此放宽为 `readonly (LearningEvent & { seq?: number })[]`，
投影路径仍传真实 `StoredEvent`，`EffectiveEvidenceItem.seq` 的语义不变。

## 5. 验收对照

| 编号 | 场景 | 测试 | 结果 |
| --- | --- | --- | --- |
| P01 | 合法候选事件来源 | `misconception-trusted-target.test.ts` › T01 + P01 | PASS（`candidate`/`proof`） |
| P02 | 跨知识点候选污染 | 同上 › T12 + P02 | PASS（`provenance_conflict`） |
| P03 | 普通同知识点证据 | 同上 › P03 | PASS（`unverified`，`proof_refs` 为空） |
| P04 | 关联其他误区的证据 | 同上 › P04 | PASS（`provenance_conflict`） |
| P05 | 合法权威关联证据 | 同上 › P05 | PASS（`evidence`/`proof`，权威解析 `trusted`） |
| P06 | 不存在的引用 | 同上 › P06 + P07 + P12 | PASS（`provenance_unknown`） |
| P07 | 空引用按人工/历史契约分类 | 同上 › P06 + P07 + P12 | PASS（`provenance_unknown`，不是 conflict） |
| P08 | 合法与污染混合 | 同上 › P08 | PASS（conflict 优先） |
| P09 | correction 后有效结果 | 同上 › P09 + P10 + C09 | PASS（`effective_result=unknown`、`corrected=true`） |
| P10 | correction 不改历史归属 | 同上 › P09 + P10 + C09 | PASS（有效视图内 `concept_id`/`misconception_id` 不变） |
| P11 | 未知来源靠自行关联升级 | 同上 › P11 | PASS（仍 `provenance_unknown`，`require_trusted` 拒绝） |
| P12 | 合法人工记录不被误判污染 | 同上 › P06 + P07 + P12 | PASS |
| P13 | 来源未知记录保留可读性 | 同上 › P13 | PASS |
| P14 | 重建后重新解析一致 | 同上 › P14 + C10 | PASS（同为 `trusted`，引用集合不变） |

P05 的说明：生产 B2 证据当前**不携带**误区关联（`learning/evidence-adapter.ts` 的既定约束第 6 条），
因此 `evidence` 分类是给 B1/B3 预留的权威形状。测试用真实 `createLearningEvidenceEvent` + 服务端
attempt 溯源字段构造该形状并走真实写入路径，验证分类规则本身。

## 6. 已知限制

- 来源判定只能证明「身份来自一次真实观察」，不能证明这条误区在教育学上成立。
  E5.2-D 的教育学诊断可信度不在本轮范围。
- 人工创建的误区如果没有任何来源事件，会长期停留在 `provenance_unknown`（可读、可人工管理，
  不可作为正式目标）。这是刻意选择：`manual` 字段本身不被当作可信标志。
- 由 `record_learning_event` 的 `derived_signals.misconception_candidates` 新写入的候选事件，
  只有在成为某条记录的**首条引用**时才证明身份；后续候选只作为附加观察。
