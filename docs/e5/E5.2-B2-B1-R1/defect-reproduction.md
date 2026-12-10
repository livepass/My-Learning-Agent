# 三个缺陷的独立复现

复现脚本：`scripts/e52-b2b1r1-reproduce.mts`。在**修正前**的候选代码（`c5f4e9c`）
上运行，产物保存在 `assets/reproduction-before/`；修正后用同一脚本重跑，产物在
`assets/reproduction-after/`。两轮使用同一份输入，只有代码不同。

## F01：实质性矛盾保护不完整

**复现输入**（`assets/reproduction-before/F01-before.json`）

- 计划：必要正确组 `g_one`（c_one, any）、`g_two`（c_two, any）；
  误区关键组 `g_sig`（m_a、m_b, **matching=all**）。
- 观察：`c_one` supported、`c_two` supported、`m_a` supported、`m_b` not_observed。

**修正前实际输出**

```json
{
  "verdict": "correct_understanding",
  "basis": {
    "signature_satisfied": false,
    "all_required_satisfied": true,
    "positive_progress": true,
    "conflict_groups": [],
    "material_conflict": false
  }
}
```

**缺陷位置**：`learning/diagnostic-derive.ts` 的 `deriveDiagnosis`。旧的矛盾检测只在
**已满足的 required 组内部**查找 `contradicted`（`groupHasQualifiedContradiction`），
完全看不到「signature 组未满足但已有合格支持成员」这一情形。

**为什么是缺陷**：`matching=all` 的 signature 组只有部分成员被支持时，组不成立，
于是 `signature_satisfied=false`；但学习者的作答里**确实**出现了指向目标误区的
合格反向证据。把它读成「没有观察到任何反向证据」并直接判 `correct_understanding`，
与本轮「关键证据优先」的设计相悖。

**修正后实际输出**（`assets/reproduction-after/F01-after.json`）

```json
{
  "verdict": "partial_understanding",
  "basis": {
    "signature_satisfied": false,
    "all_required_satisfied": true,
    "positive_progress": true,
    "conflict_groups": [],
    "material_conflict": false,
    "incomplete_signature_support": true,
    "incomplete_signature_groups": ["g_sig"]
  }
}
```

## F02：逐指标 Schema 不完整

**复现输入**：`assets/reproduction-before/F02-before.json`，14 个逐指标变体，经真实
`evaluateDiagnosis` 入口。

| 编号 | 注入内容 | 修正前 | 修正后 |
|---|---|---|---|
| F02-01 | `unexpected_field: true` | **被接受** | `MALFORMED_OUTPUT` |
| F02-02 | `misconception_id: "another_target"` | **被接受** | `MALFORMED_OUTPUT` |
| F02-03 | `provenance: "qualified"` | 拒绝（已有专用码） | `MALFORMED_OUTPUT` |
| F02-04 | `verdict: "correct_understanding"` | 拒绝（已有专用码） | `VERDICT_MISMATCH` |
| F02-05 | `side: "misconception"` | **被接受** | `MALFORMED_OUTPUT` |
| F02-06 | `material_conflict: false` | **被接受** | `MALFORMED_OUTPUT` |
| F02-07 | `quote: 123` | 拒绝（被当成空引文） | `MALFORMED_OUTPUT` |
| F02-08 | `quote: null` | 拒绝（被当成空引文） | `MALFORMED_OUTPUT` |
| F02-09 | `quote: ["..."]` | 拒绝（被当成空引文） | `MALFORMED_OUTPUT` |
| F02-10 | not_observed 携带引文 | `NOT_OBSERVED_WITH_QUOTE` | 同左 |
| F02-11 | paraphrase 携带引文 | `INVALID_FORM` | 同左 |
| F02-12 | 合法原文引文 | 接受 | 接受 |
| F02-13 | 不存在的引文 | 接受（降级 none） | 接受（降级 none） |
| F02-14 | 超长引文 | 接受（降级 none） | 接受（降级 none） |
| F02-15 | 普通题带 `diagnostic_observations` | 422 `invalid_assessment` | 同左 |

**缺陷位置**：`learning/diagnostic-derive.ts` 的 `qualifyDiagnosticJudgments`。

- 旧实现只单独拦 `provenance` / `verdict` 两个字段，其余未知字段（`misconception_id`、
  `side`、`material_conflict` 等）**静默接受**：模型填了也不会生效，但记录里会看起来
  像是模型声明过。
- 引文类型检查是 `typeof item.quote === "string" ? ... : ""`：数字、`null`、数组都被
  归一成空字符串，与「引文不存在」的**降级**路径混为一谈。格式错误应当是受控拒绝
  （`invalid_assessment`），不是静默降级。

**修正后**：逐指标对象是闭合白名单（`indicator_id` / `judgment` / `form` / `quote`），
未知字段与非法 `quote` 类型走 `MALFORMED_OUTPUT`；`provenance` / `verdict` 保留原有
专用拒绝码。来源资格不足（引文不存在、超长）仍按冻结规则降级，不拒绝整份输出。

## F03：持久化完整性校验不充分

**复现输入**：`assets/reproduction-before/F03-before.json`。先写一条真实记录，再篡改
一个字段，最后用真实 `LearningRecordStore.get` 读回。

| 编号 | 篡改 | 修正前 | 修正后 |
|---|---|---|---|
| F03-01 | 合法普通历史题 | 接受 | 接受 |
| F03-04 | 有计划、无 `repair_target` | **接受** | `RECORD_CORRUPT` |
| F03-05 | `misconception_id` 不一致 | 拒绝 | `RECORD_CORRUPT` |
| F03-06 | `question_id` 不一致 | 拒绝 | `RECORD_CORRUPT` |
| F03-07 | `question_version` 不一致 | 拒绝 | `RECORD_CORRUPT` |
| F03-08 | `question_kind` 不一致 | **接受** | `RECORD_CORRUPT` |
| F03-09 | `target_description_snapshot` 不一致 | **接受** | `RECORD_CORRUPT` |
| F03-10 | 不支持的 `diagnostic_version` | 拒绝 | `RECORD_CORRUPT` |
| F03-12 | 诊断 `answer_sha256` 不一致 | **接受** | `RECORD_CORRUPT` |

**缺陷位置**：`learning/record-store.ts` 的 `validateRecord`。

- 旧的计划校验只在 `question.repair_target` **存在时**才比对误区身份；没有
  `repair_target` 的计划直接放行。
- 没有比对 `target_description_snapshot` 与 `repair_target.description`。
- 没有比对 `plan.question_kind` 与 `question.kind`。
- 保存的 `assessment.diagnosis` 完全没有校验：`answer_sha256` 可以指向另一段文本。

**修正后**：新增 `contracts.ts` 的 `validateQuestionDiagnosticBinding` 与
`validateDiagnosisBinding` 两条统一规则，分别用于题目提交、记录读回与评分快照；
诊断与作答身份/哈希不一致即 `RECORD_CORRUPT`。

## 无法复现的项

无。三个缺陷都在修正前的代码上以确定性输入复现，并保存了原始输出。

## 复现命令

```powershell
node_modules/.bin/tsx scripts/e52-b2b1r1-reproduce.mts docs/e5/E5.2-B2-B1-R1/assets/reproduction-before
node_modules/.bin/tsx scripts/e52-b2b1r1-reproduce.mts docs/e5/E5.2-B2-B1-R1/assets/reproduction-after
```
