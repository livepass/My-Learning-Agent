# E5.2-A 审查验收

日期：2026-12-01
分支：`research/e52-a-misconception-audit`
基准：`58766c3`（tree `04e1136`）
性质：源码审查 + 受控实验；生产代码零修改。

---

## 1. 审查门禁

| 门禁 | 结论 | 依据 |
|---|---|---|
| A-G01 基准与 E5.1 封存版本一致 | PASS | `origin/main` `58766c3` / tree `04e1136` |
| A-G02 完整追踪误区创建及写入入口 | PASS | `source-audit.md` §3：auto-profile、Agent 工具、用户编辑、B2、前置诊断 |
| A-G03 误区身份与课程归属契约 | PASS | `misconception_id + concept_id`；无 `course_id`，经 state 推导；A06 |
| A-G04 四种状态真实产生路径 | PASS | active/repairing 自动；resolved/stale 仅人工/导入（A14/A15，源码无赋值） |
| A-G05 已有状态转换条件 | PASS | A01–A12；质量门槛四项 |
| A-G06 人工保护与证据重放 | PASS（A19 由 R2-Final 补测） | A17/A18/A20；A19F 见 `docs/e5/E5.2-A-Final/correction-rebuild-validation.md` |
| A-G07 教学→验证误区身份断点 | PASS | `mechanism-map.md` §2–§3：Offer 起丢失，后续层无字段 |
| A-G08 B2 正式证据关联缺口 | PASS | `buildEvidenceFromAssessment` 无参数；G0/G2 与 G0C 证据为 `N/A` |
| A-G09 出题/评分是否针对误区 | PASS | 题目与 rubric 无目标字段；生成提示无误区要求 |
| A-G10 A01–A20 有实际结果 | PASS（A19F/A20F 见 R2-Final） | `docs/e5/E5.2-A-Final/assets/original-test-logs/audit-run-original.txt` |
| A-G11 G0–G5 有实际结果 | PASS | 同上，G1−G0 差异明确 |
| A-G12 R01–R08 一致性核查 | PASS | R02 确认 repairing 推荐缺口 |
| A-G13 区分缺陷与待验证风险 | PASS | `gap-analysis.md` 分类表 |
| A-G14 确定 E5.2-B 最小方案 | PASS | `e52-b-proposal.md` 方案二 |
| A-G15 未修改生产机制/冻结边界 | PASS | `git status` 仅新增审查测试与 docs |
| A-G16 结论可追溯 | PASS | 源码位置、日志、实验输出 |

---

## 2. 测试执行

| 项目 | 结果 |
|---|---|
| 新增诊断实验 | `e52-a-misconception-audit.test.ts`：**35 个用例**通过（原报告写 36，已在 R2-Final 更正） |
| 原始日志 | `docs/e5/E5.2-A-Final/assets/original-test-logs/audit-run-original.txt`（`*.log` 被 `.gitignore` 排除，R2-Final 以同名 `.txt` 字节级副本补交，sha256 一致） |
| 定向回归 | `docs/e5/E5.2-A-Final/assets/original-test-logs/targeted-run-original.txt`：13 文件 / 194 用例（不含诊断实验本身） |
| 全量 | **未执行**（未改生产代码/依赖/构建配置，按任务 §十四 继承 E5.1 基线 231/2798） |
| 构建 | **未执行**（无生产改动） |

> 35 与 37 的差别：测试函数 35 个；`E52A {}` 观测行 37 条，因为 G0/G1 各多打印一次 `*-again` 复核，另有 1 条 `G1-G0` 汇总行。两者都不是 36。

---

## 3. 限制

1. ~~**A19**：未重新构造 correction 事件~~ → **R2-Final 已用真实 correction 事件补测**：`repairing → active`，有效证据为 `unknown`（`A19F`）。
2. 实验为纯函数 + 内存画像；G0 的正式 B2 仅经 `buildEvidenceFromAssessment` 构造，未走真实评分模型。**R2-Final 增补了严格控制变量（同一事件仅差 `misconception_id`）的 G0C/G1C，但仍不是 HTTP 级业务闭环。**
3. 评分结果由夹具控制，不能证明 rubric 对误区的实际判别能力。
4. 未覆盖 `recognition`/`manual_override` 等全部 kind；`isRetrieval` 边界由源码确认。
5. 真实模型仍不可用（403）；本轮不涉及教学质量。
6. **误区 ID 冲突**：原报告只把“按描述生成 ID”列为可后续归并，**R2-Final 已复现跨知识点/跨课程错误合并**，升级为 E5.2-B 前置安全门禁（见 `docs/e5/E5.2-A-Final/misconception-identity-validation.md`）。

---

## 4. 审查回答

| 问题 | 回答 |
|---|---|
| 能否识别并创建可信的具体误区？ | 能创建记录，但主要来自模型候选，不要求正式作答证据；"可信"目前只到“有稳定 ID + concept 归属” |
| 误区机制实现到什么程度？ | 模型 + 创建 + 视图 + active/repairing 转换 + 人工保护；缺正式证据关联、题目针对性、resolved 生命周期 |
| 哪个环节导致正式证据无法关联？ | 从教学 Offer 开始丢失 ID；请求/题目/评分/适配器均无字段，`buildEvidenceFromAssessment` 无参数 |
| 关联后状态引擎能否正确变化？ | 能：合格 correct → repairing；错误/部分 → active；无自动 resolved |
| 验证练习能否判断原误区修复？ | 不能：题目与评分不针对具体误区 |
| repairing 是否有推荐缺口？ | **有**：R02 降级为 `practice/fragile_evidence`，不再安排误区修复验证 |
| 可复用模块？ | 现有 `applyEvidence`、投影、推荐、`buildEvidenceFromAssessment`、`generation` 冻结身份 |
| E5.2-B 最小修改？ | 题目目标 + 请求/证据字段 + 服务端归属校验 + 生成/评分针对性 + repairing 推荐 |
| 不应重复研发？ | 新状态引擎、新权重/掌握度、新推荐排序、新 B2 状态机、以 Agent 工具替代正式证据 |

---

## 5. 最终审查状态

**`AUDIT_PASS_WITH_LIMITATIONS`**（E5.2-A 原始结论）

理由：六项研究问题均有源码证据与受控实验结果；核心断点（证据无 ID、题目无目标、repairing 推荐降级）已定位；A19 correction 未实测、实验非 HTTP 级，登记为限制。审查任务完成，不代表误区修复功能已实现。

### 5.1 E5.2-A-Final 复核（2026-12-01）

补正后状态：**`AUDIT_PASS_WITH_LIMITATIONS`**（限制项已变更，非新增）。

| 原问题 | 补正结果 |
|---|---|
| 原始日志未提交 | 已补交字节级副本（sha256 一致）；根因为 `.gitignore` 的 `*.log` |
| 36 个用例 | 实际 **35**（17 项补正实验另计 17） |
| G0/G1 置信度 0.9 vs 0.8 | 新增 G0C/G1C：同一 B2 事件、仅 `misconception_id` 不同，`evidence_weight=0.68` 完全一致 |
| A19 未构造 correction | A19F 真实 correction：`repairing → active`，有效证据 `unknown` |
| A20 仅重复投影 | A20-F1–F5 真实持久化重建：业务字段一致；发现“无账本来源的 derived 掌握度会被重写” |
| A06 结论过宽 | 限定为“状态引擎按 `concept_id` 拒绝转换”，不代表服务端课程门禁；完整门禁留 E5.2-B |
| G0–G5 实验层级 | 明确为适配器/状态机制级，不是 B2 HTTP 业务闭环 |
| 误区 ID 冲突 | **已复现**：跨知识点/跨课程/规范化/24 字符截断均合并 → E5.2-B 前置门禁 |

详见 `docs/e5/E5.2-A-Final/final-acceptance.md`。
