# E5.2-A-Final 最终验收

日期：2026-12-01
分支：`research/e52-a-misconception-audit`
父提交：`fdec6542f5d76fb8b82d1cc7e0598c711a98633e`
性质：审查证据补正；生产代码零修改
最终状态：**`AUDIT_PASS_WITH_LIMITATIONS`**

---

## 1. 门禁矩阵

| 编号 | 条件 | 结论 | 依据 |
|---|---|---|---|
| F-G01 | 基准正确，原 E5.2-A 提交保留 | PASS | `assets/baseline/git-baseline.txt`；父提交未改写 |
| F-G02 | 原始日志补交或登记丢失 | PASS | `assets/original-test-logs/README.md`：`.gitignore:16:*.log` 根因、sha256 一致副本 |
| F-G03 | 测试数量可核实 | PASS | 原始 1 文件 / **35** 用例；本轮 1 文件 / **17**；定向 15 文件 / **246**；均含退出码 |
| F-G04 | G0/G1 严格控制 | PASS | `controlled-comparison.md`：同一 `evidence_id`、weight 0.68、conf 0.8，仅差 `misconception_id` |
| F-G05 | A19 实际执行合法 correction | PASS | `A19F`：`repairing → active`，有效证据 `unknown`，`cor_09b839da…` |
| F-G06 | A20 实际执行持久化重建 | PASS | `A20-F1–F4` 业务字段一致；`F5` 发现掌握度重写缺陷 |
| F-G07 | 身份冲突风险获得实际验证 | PASS | `misconception-identity-validation.md`：四类冲突均复现，`IDENTITY_COLLISION_CONFIRMED` |
| F-G08 | 已确认问题与潜在风险区分 | PASS | `final-audit.md` §4、`gap-analysis.md` 分类表 |
| F-G09 | A06 课程归属结论修正 | PASS | E5.2-A 报告已限定为“状态引擎按 `concept_id` 拒绝转换” |
| F-G10 | G0–G5 实验层级修正 | PASS | 明确为适配器/状态机制级，非 B2 HTTP 闭环 |
| F-G11 | E5.2-B 方案按真实结果更新 | PASS | `e52-b-proposal.md` 新增 §3.0 身份前置门禁、§3.3(7) Agent 边界 |
| F-G12 | 未修改生产代码与冻结范围 | PASS | `git status` 仅 5 份文档 + 1 个诊断测试 + 新证据目录 |
| F-G13 | 全部必要证据提交远程 | PASS | 本目录 18 个文件 + 1 个测试文件，见 §6 |
| F-G14 | 未执行项目与限制如实登记 | PASS | §4 |

---

## 2. 测试与检查

| 项目 | 结果 | 性质 |
|---|---|---|
| `e52-a-final-verification.test.ts` | **17 / 17 通过**，`EXIT=0` | 本轮新执行 |
| 定向回归（15 文件） | **246 / 246 通过**，`EXIT=0` | 本轮新执行 |
| 其中：E5.2-A 原诊断 | 35 用例 | 本轮重跑（原始日志另存） |
| 其中：13 个既有误区相关套件 | 194 用例 | 本轮重跑 |
| 后端 `tsc --noEmit` | 0 错误 | 本轮执行 |
| 前端 `tsc --noEmit` | 0 错误 | 本轮执行 |
| 完整构建 `npm run build` | **未执行** | 无生产/构建配置改动，按任务 §10.4 继承 |
| 全量测试 | **未执行** | 继承 E5.1 基线 231 文件 / 2798 用例 / 2795 通过 / 0 失败 / 3 跳过 |

> 仓库在加入本轮的 17 个诊断用例后，逻辑总量为 232 文件 / 2815 用例；**该数字未被执行**，不得作为通过结果引用。

用例明细：

```text
G0C, G1C, G1C vs G0C          3
A19F                          1
A20-F1 … A20-F5               5
ID01 … ID08                   8
合计                         17
```

---

## 3. 关键结论

1. **严格单变量下，关联误区确实改变状态与推荐**（G0C → G1C：`active → repairing`、`misconception → fragile`、`learn → practice`）。
2. **correction 能撤销修复效果**（A19F），但 `evidence_ids` 仍保留该证据，不能当作“修复证据计数”。
3. **持久化重建对账本内生画像业务等价**（A20-F1–F4），人工 `resolved` 受保护且无变化时不重写文件。
4. **无账本来源的 derived 掌握度会被重建重写**（A20-F5，0.56065 → 0.3043625），已登记为缺陷，不影响误区状态。
5. **误区 ID 冲突已确认**（ID01–ID08）：跨知识点/跨课程/规范化/截断四类合并，课程 B 作用域读取为 0 条，课程 B 事件挂到课程 A 误区。这是 E5.2-B 的**前置安全门禁**。
6. **`misconception.evidence_ids` 混用 `evt_*` 与 `evd_*`**：计数需走有效证据视图。

---

## 4. 未执行与已知限制

| 项目 | 状态 | 说明 |
|---|---|---|
| 真实模型教学 | `REAL_MODEL_VALIDATION_NOT_EXECUTED` | bailian 403，未改配置、未重试 |
| B2 完整 HTTP 出题/评分闭环 | 未执行 | 本轮为适配器/状态机制级；列为 E5.2-B 验收要求 |
| 真实浏览器学习闭环 | 未执行 | 本轮不涉及界面改动 |
| 全量测试 / 完整构建 | 未执行 | 仅文档 + 诊断测试；继承 E5.1 基线 |
| 多级 correction 链 | 未覆盖 | 单级修正已实测 |
| 多归档段重建 | 未覆盖 | 由既有 `rebuild-profile.test.ts` 覆盖 |
| 真实用户画像中的历史合并记录 | 未统计 | 不读取真实数据 |
| 长期学习效果 / 误区实际修复效果 | 未验证 | 超出审查范围 |

非阻塞限制（不影响本轮审查结论）：真实模型不可用、未做 HTTP 级闭环、A20-F5 数据来源缺陷、身份冲突待 E5.2-B 修复。

---

## 5. 对 E5.2-B 的交付结论

**可以进入 E5.2-B 设计，但实施顺序必须是：**

```text
第 0 步：误区身份唯一性（concept_id + misconception_id）
    ↓
第 1 步：服务端权威目标 + 题目冻结
    ↓
第 2 步：针对性生成与评分判据
    ↓
第 3 步：正式证据携带已验证 ID
    ↓
第 4 步：repairing 的持续验证推荐
```

理由：若先做证据关联、后修身份，跨课程/跨知识点合并会让“服务端回查通过”落到错误的误区记录上，证据污染无法在事后区分。

---

## 6. 证据清单

| 路径 | 内容 |
|---|---|
| `assets/baseline/git-baseline.txt` | main / 父提交 / tree |
| `assets/original-test-logs/audit-run-original.txt` | E5.2-A 原始诊断日志（35 用例，sha256 `e12db70b…`） |
| `assets/original-test-logs/targeted-run-original.txt` | E5.2-A 原始定向日志（13 文件 / 194） |
| `assets/original-test-logs/README.md` | 忽略规则根因、校验和、36→35 更正 |
| `assets/final-test-logs/final-verification-final.txt` | 本轮 17 用例 + 19 条观测 |
| `assets/final-test-logs/targeted-tests-final.txt` | 本轮 15 文件 / 246 |
| `assets/final-test-logs/iteration-1.txt` / `iteration-2.txt` | 夹具设计迭代（非生产失败） |
| `assets/controlled-comparison/G0C-G1C.json` | 严格对照原始观测 |
| `assets/correction/A19F.json` | correction 前后状态 |
| `assets/rebuild/A20.json` | F1–F5 重建前后业务字段 |
| `assets/identity-collision/ID01-ID08.json` | 身份冲突原始观测 |
| `assets/state-before-after/final-observations.json` | 全部 19 条观测汇总 |
| `final-audit.md` / `controlled-comparison.md` / `correction-rebuild-validation.md` / `misconception-identity-validation.md` / `final-acceptance.md` | 本轮 5 份报告 |
