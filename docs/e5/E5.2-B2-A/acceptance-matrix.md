# 验收门禁（G01–G25）

判定口径：门禁问的是“本轮是否完成了这项审查/设计”，不是“新机制是否有效”。凡属后者的，单列在 §2，不冒充门禁通过。

---

## 1. 门禁表

| 门禁 | 要求 | 状态 | 证据 |
| --- | --- | --- | --- |
| G01 | Git 基准明确 | **PASS** | `baseline-audit.md` §1；`assets/git/refs.txt`（HEAD = `origin/main` = `4c21b7e`，tree `0bf68209`） |
| G02 | B1 封存机制未被修改 | **PASS** | `assets/git/status.txt` 仅两项未跟踪；`repair-target.ts`、`state-engine.ts`、`evidence-adapter.ts` 零改动 |
| G03 | 现有题目生成完整链路已审查 | **PASS** | `existing-question-generation-audit.md` Q01–Q15 + §3 九节点信息流 |
| G04 | 现有普通评分机制已审查 | **PASS** | `existing-assessment-audit.md` A01–A18 |
| G05 | 作答快照及提示机制已审查 | **PASS** | `existing-evidence-boundary.md` §2.1–2.2 |
| G06 | 学习证据适配器及 B3 边界已审查 | **PASS** | `existing-evidence-boundary.md` §2.3–2.5、§3 |
| G07 | 实际 Provider 出题输入已捕获 | **PASS** | `assets/diagnostic-experiments/provider-input/`：48 份 `*.prompt.txt` + 48 份 `*.request.json` |
| G08 | 实际 Provider 评分输入已捕获 | **PASS** | 同上；M1 环境 24 次评分调用的 Prompt 与请求体（4 份 `*-calls.json` 为调用索引） |
| G09 | M1/M2 评分上下文差异已检查 | **PASS** | E04：`scoring_prompts_identical: true`，长度 `[928, 928]`；`assets/.../contract-level/e04-comparison.json` |
| G10 | 正确答案与错误解释对照已验证 | **PASS** | E01A/B/C 经真实路由与评分链：`correct 1` / `partial 0.5` / `incorrect 0` |
| G11 | 错误答案与指定误区区别已研究 | **PASS** | E02 与 D06/D07：两者证据完全相同（`application/incorrect/0`） |
| G12 | 证据不足表达能力已研究 | **PASS** | D09（只给输出 → `partial 0.25`）；`diagnostic-contract-design.md` §2.3、§2.4；`cross-domain-design.md` §2 |
| G13 | 提示辅助及独立回答区别已研究 | **PASS** | E03 生产半边 + 契约半边；`cross-domain-design.md` §1 |
| G14 | 现有能力不足具有实际证据 | **PASS** | 真实源码 + 受控实验：`existing-assessment-audit.md` §4 三项缺陷，分别对应 E05（422）、E04（Prompt 不含目标）、D06/D07（不可区分）；`existing-evidence-boundary.md` §4 九行表 |
| G15 | 相关成熟方法及文献具有真实来源 | **PASS** | 14 个 DOI 全部可在 Crossref 核验（`assets/literature/`）；11 篇摘要级、3 篇标注“仅书目” |
| G16 | 至少三个候选设计已比较 | **PASS** | `candidate-comparison.md` A/B/C × 11 维度 |
| G17 | 最终推荐方案具有明确依据 | **PASS** | `candidate-comparison.md` §4（逐条对回 §4.2 的否决理由与三项缺陷） |
| G18 | 专项诊断契约完整 | **PASS** | `diagnostic-contract-design.md`：计划、结果、逐指标判定、联合结果、引文规则、版本兼容 |
| G19 | 模块连接与信息传递完整 | **PASS** | `information-flow-design.md` E1–E14 九字段表 + `assets/diagrams/01–04` |
| G20 | 普通练习及历史兼容方案明确 | **PASS** | `implementation-plan.md` §9–§10；`diagnostic-contract-design.md` §6 |
| G21 | B2 与 B3 职责边界明确 | **PASS** | `existing-evidence-boundary.md` §3；`assets/diagrams/04-b2-b3-boundary.md` |
| G22 | 跨领域适用性已研究 | **PASS** | `cross-domain-design.md` §3；X01–X04 四领域实验 |
| G23 | 后续真实模型验证方案明确 | **PASS** | `real-model-evaluation-plan.md`：48 样本、E0/E1/E2、四类指标 + 红线指标、题目质量七条 |
| G24 | 最小生产实现范围明确 | **PASS** | `implementation-plan.md` 14 项 + §14 明确不在范围 |
| G25 | 未修改生产机制且原始证据完整 | **PASS** | `git status --short` 仅 `docs/e5/E5.2-B2-A/` 与 `scripts/e52-b2a-diagnostic-experiments.mts`；217 份实验产物在 `assets/diagnostic-experiments/` |

**25/25 PASS。** 但“全部 PASS”只说明本轮该做的审查与设计都做了，不说明设计是对的，更不说明新机制有效——见 §2。

---

## 2. 不构成门禁、但必须标注为未验证的事项

这些不在 G01–G25 里，但如果读者把“25/25 PASS”读成“方案已验证”，就会犯规范明确禁止的错误。因此单列：

| 事项 | 状态 | 说明 |
| --- | --- | --- |
| 候选机制能否可靠识别指定误区 | **NOT_VERIFIED** | 本轮评分侧全部为确定性 fixture，不阅读作答。`real-model-evaluation-plan.md` 未执行 |
| 生成模型能否产出合格的诊断计划 | **NOT_VERIFIED** | 同上；计划质量需人工评审（§5.2） |
| 跨领域真实效果 | **NOT_VERIFIED** | X01–X04 只证明“分数与证据行为一致”，不证明模型判定可靠 |
| 提示辅助会降低证据资格 | **NOT_VERIFIED / 不可触发** | 生产无 exposure 写入者，`hint_level` 恒 0 |
| 诊断结果不会导致误区状态误推进 | **设计上成立，未运行验证** | 本轮 `evidence-adapter.ts` 零改动；B2 交付后该保护变为“B3 未实现” |
| 文献的机制细节 | **摘要级** | 3 篇仅书目；无全文；`literature-review.md` §0 已声明 |
| 题目质量（§13.4 七条） | **未评估** | 属实现后验证 |
| 一次调用能否稳定产出两份结果 | **未测** | 若不行，退路是拆成两次调用（+1 调用），需重新评估成本 |

---

## 3. 关键要求逐条核对

规范对三个门禁有额外要求：

- **G14 必须具有真实源码及受控实验支持。** 满足：源码位置见 `existing-assessment-audit.md` §2（逐条行号）；受控实验见 `diagnostic-capability-experiments.md` D01–D10 / E01–E05 / X01–X04，原始产物 217 份。
- **G15 不得使用虚构文献。** 满足：14 个 DOI 全部有 Crossref 响应文件；标题、作者、卷期页码与 Crossref 记录一致（`literature-review.md` §1）。三篇无摘要的已标“仅书目”，未据其陈述任何机制细节。
- **G17–G19 必须能够解释模块设计与实际缺陷之间的对应关系。** 满足：`candidate-comparison.md` §4.2–§4.4 把每个设计选择对回三项已确认缺陷；`information-flow-design.md` §0 的“信息在 ⑤ 之后、⑧ 之前丢失”与 E04 的 `target_section: false` 直接对应；§5 列出三种必须拒绝的连接方式。

---

## 4. 状态判定

```text
G01–G25: 25 PASS / 0 FAIL / 0 NOT_VERIFIED / 0 BLOCKED
```

注意：这个结果**不**等于“诊断机制已通过生产验收”。规范明确：“不得将尚未实现的候选机制登记为已经通过生产验收。”本文件与 `final-report.md` 都不作此主张。
