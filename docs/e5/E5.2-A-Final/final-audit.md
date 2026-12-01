# E5.2-A-Final 审查补正

日期：2026-12-01
分支：`research/e52-a-misconception-audit`（沿用，不新建）
性质：审查证据补正；**生产代码零修改**

---

## 1. 开发基准

| 项目 | 值 |
|---|---|
| `origin/main` | `58766c37e7cd4f2ef73ccd9d57fcab89f2a2118c` |
| `origin/main^{tree}` | `04e113608286c0595ba6cd9885ec21953f692fab` |
| E5.2-A 父提交 | `fdec6542f5d76fb8b82d1cc7e0598c711a98633e` |
| E5.2-A 父 tree | `59b5a9926fb643cbc1639df936117dacf48dc595` |
| 本地起始 HEAD | `fdec6542`，工作区 clean |
| 远程新提交 | 无（`git fetch origin --prune` 后三者与任务登记一致） |

原始 E5.2-A 提交、报告、实验 JSON 均保留未删改；本轮只在其上追加，并对 5 份报告做**带说明的更正**（`git diff` 可查原结论）。

---

## 2. F01–F09 处理结果

| 编号 | 原问题 | 实际处理 | 结论 |
|---|---|---|---|
| F01 | 诊断实验日志未提交 | 根因 `.gitignore:16:*.log`；原始文件仍在，以字节级 `.txt` 副本补交，sha256 一致 | 已补交 |
| F02 | 定向回归日志未提交 | 同上；另补本轮带元数据的 `targeted-tests-final.txt` | 已补交 |
| F03 | 36 个测试与源码不符 | 实际 **35** 个测试函数（37 条观测行）；更正相关报告中的统计与说明 | 已更正 |
| F04 | G0/G1 置信度 0.9 vs 0.8 | 新增 G0C/G1C：同一 B2 事件、仅注入 `misconception_id`，其余全部相同 | 已严格控制 |
| F05 | A19 未构造 correction | A19F：真实 `createEvidenceCorrectionEvent` + `recordEventAndUpdateProfile` | 已实测 |
| F06 | A20 非持久化重建 | A20-F1–F5：`mkdtemp` 隔离目录 + `rebuildLearnerProjection` | 已实测 |
| F07 | A06 结论过宽 | 报告限定为“状态引擎按 `concept_id` 拒绝转换”，不再声称课程门禁通过 | 已修正 |
| F08 | G0–G5 非完整 B2 | 明确为“适配器 + 状态机制”层级；完整 HTTP 验收列为 E5.2-B 要求 | 已修正 |
| F09 | 误区 ID 可能跨知识点冲突 | ID01–ID08 全部执行，四类冲突均复现 | **已确认（前置门禁）** |

---

## 3. 原审查报告中的错误与限制

| 位置 | 原表述 | 实际 |
|---|---|---|
| `acceptance.md` §2 | 36 个用例 | 35 个测试函数；原报告把观测行/测试函数混为一谈 |
| `acceptance.md` §3 | A19 correction 未实测 | 已由 A19F 补测：`repairing → active` |
| `controlled-experiments.md` §3 | A20 = 两次纯函数投影 | 现在补有真实持久化重建；原结论只证明投影确定性 |
| `controlled-experiments.md` §4 | G0/G1 对照 | 评价者置信度不同（0.9 vs 0.8），原对照不是单变量 |
| `gap-analysis.md` | “跨课程误区被课程 A 证据移动 → 已排除” | A06 只证明 `applyEvidenceToLinkedMisconception` 因 `concept_id` 不匹配返回 `false`；**未**验证事件日志、服务端写入、课程作用域 |
| `gap-analysis.md` | “同一知识点多误区按描述生成 ID → 否（可后续归并）” | 实际会造成跨知识点/跨课程**错误合并**，升级为必须修复的前置项 |
| `source-audit.md` §4.3 | A19/A20 描述 | 已改为指向本轮实测 |
| `mechanism-map.md` §3 | 隐含“补上 `misconception_id` 即可关联” | 已加 §3.1：ID 只由描述生成，不保证跨知识点/跨课程唯一 |

---

## 4. 本轮新增结论

1. **严格单变量对照下，关联误区仍改变状态与推荐**：G0C/G1C 的 `evidence_id`、`evidence_weight=0.68`、`hint=0`、`result=correct`、`score=1`、`evaluator=rubric`、`confidence=0.8` 全部相同，唯一差异是 `misconception_id`；M1 由 `active → repairing`，标签 `misconception → fragile`，推荐 `learn/active_misconception → practice/fragile_evidence`。原结论成立，且不再受置信度差异干扰。

2. **correction 能撤销修复效果**：A19F 中唯一支持 `repairing` 的正确证据被修正为 `unknown` 后，有效证据视图为 `unknown`，M1 回到 `active`，推荐回到 `learn/active_misconception`，画像版本 2→3→4。

3. **持久化重建对业务字段是幂等的**：A20-F1（repairing）、F2（incorrect 后再 active）、F3（correction 后 active）、F4（人工 `resolved`）重建前后 `status`、`evidence_ids`、`manual.status`、`state_label`、`mastery`、`confidence`、`action`、`reason_code` 完全一致；F4 的 `changed=false`。

4. **重建会重写“无账本来源的 derived 掌握度”**（A20-F5）：`0.56065 → 0.3043625`，confidence `0.69125 → 0.598625`，相对增益不变。原因是 `resetDerivedFields` 对 `origin:"derived"` 一律重置为 0.05，与其注释“只有能在账本中解析出证据才视为 derived”不一致。影响范围：导入/种子/手工构造的画像，不影响由真实事件累积出来的状态，也不改变误区状态与推荐。

5. **误区 ID 冲突已确认**（详见 `misconception-identity-validation.md`）：跨知识点、跨课程、规范化相同、24 字符截断四种情况都会合并为同一条记录；课程 B 作用域读到 0 条误区，课程 B 的事件 ID 落到课程 A 的误区上。

---

## 5. 生产代码零修改证明

```text
$ git status --short
 M docs/e5/E5.2-A/acceptance.md
 M docs/e5/E5.2-A/controlled-experiments.md
 M docs/e5/E5.2-A/e52-b-proposal.md
 M docs/e5/E5.2-A/gap-analysis.md
 M docs/e5/E5.2-A/source-audit.md
?? apps/learning-agent/src/e52-a-final-verification.test.ts   # 仅诊断测试
?? docs/e5/E5.2-A-Final/
```

- 无 `apps/learning-agent/src/**` 生产文件改动；
- 无 `web/src/**` 改动；
- 无依赖、构建配置、`.gitignore` 改动；
- `git diff --stat` 仅 6 份文档（+94 / −25），且每处更正都保留了原结论的上下文。

新增的 `e52-a-final-verification.test.ts` 只调用现有导出（`recordEventAndUpdateProfile`、`rebuildLearnerProjection`、`applyEvidenceToLinkedMisconception`、`buildEvidenceFromAssessment`、`recommendNextLearningActions`），不含任何生产逻辑替身。
