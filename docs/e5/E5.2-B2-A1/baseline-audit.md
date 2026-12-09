# 基线审计（T01）

本文件记录本轮开始时的仓库状态，以及对照上一轮独立审查指出的四项逻辑问题的复核结论。

---

## 1. Git 基准

命令与输出（原始记录：`assets/git/refs.txt`、`assets/git/status.txt`、`assets/git/production-changes.txt`）：

```text
git fetch origin --prune          → 无输出（已是最新）
git rev-parse origin/main         → 4c21b7e4777951f46935b4df03ce8595f17102de
git rev-parse origin/main^{tree}  → 0bf68209cc318d9f5b18ad104b09e68bd5b3e386
git rev-parse origin/research/e52-b2-diagnostic-assessment-design
                                  → 02aed79f8842e2b9a4ec95d2c0a66a6822d6c248
git rev-parse origin/research/...^{tree}
                                  → 39c5e005aad906de78c3f41a31ff34be404b2106
git rev-parse HEAD                → 02aed79f8842e2b9a4ec95d2c0a66a6822d6c248
git status --short                → ?? docs/e5/E5.2-B2-A1/
```

| 项 | 值 |
| --- | --- |
| 基线（main） | `4c21b7e4777951f46935b4df03ce8595f17102de`，tree `0bf68209` |
| B2-A 研究分支远端 | `02aed79f8842e2b9a4ec95d2c0a66a6822d6c248`，tree `39c5e005` |
| 本地 HEAD | 同远端 |
| 未提交材料 | 只有 `docs/e5/E5.2-B2-A1/`（本轮新建） |

---

## 2. 检查项

| 检查 | 结果 |
| --- | --- |
| B2-A 最新研究提交 | `02aed79`，即 B2-A 的证据绑定提交 |
| B2-A 相对 main 的差异 | 全部在 `docs/e5/E5.2-B2-A/` 与 `scripts/e52-b2a-diagnostic-experiments.mts` |
| 是否有其他未提交研究材料 | 无（`git status --short` 只有本轮目录） |
| 是否有生产代码变更 | **无**。`git diff --name-only 4c21b7e HEAD -- apps/ electron/ package.json package-lock.json` 返回 0 行（`assets/git/production-changes.txt` 为空） |
| 是否已开始但未登记的 B2 实现 | **无**。`apps/learning-agent/src` 下没有 `diagnostic-plan` / `diagnostic-derive` 等文件；`grep` 无诊断类型定义 |

---

## 3. 复核四项逻辑问题

上一轮独立审查指出四项问题。本轮不是“照抄旧契约”，而是逐项复核旧契约原文。

### 3.1 诊断状态判定规则不互斥

**复核结论：确认存在。**

旧规则（`docs/e5/E5.2-B2-A/diagnostic-contract-design.md` §2.4）：

```text
correct_understanding：所有 misconception 侧指标都不是 supported，且至少一条 correct 侧 supported。
misconception_present：至少一条 misconception 侧指标 supported。
partial_understanding：两侧各有 supported。
```

设 `C` = 至少一条 correct 侧 supported，`M` = 至少一条 misconception 侧 supported。则：

- `correct_understanding` = `C ∧ ¬M`
- `misconception_present` = `M`
- `partial_understanding` = `C ∧ M`

`C ∧ M` 同时满足 `misconception_present` 与 `partial_understanding`。**确认重叠。**

修正见 `diagnostic-decision-rules.md` §2–§3。

### 3.2 正确理解的必要证据定义不足

**复核结论：确认存在。**

旧规则只要求“至少一条 correct 侧 supported”。这意味着一条正确指标被支持、其余全部 `not_observed`，仍判 `correct_understanding`。

实例：作答“b 是一个新的列表对象”只说明外层独立（`c_outer`），完全没有提内层共享（`c_inner`），旧规则会判正确理解。

修正见 `required-evidence-contract.md` §2（必要组）与 `diagnostic-decision-rules.md` §2.3（第 3 级要求全部必要组）。实验证据：D13。

### 3.3 同义概括可能绕过原文证据校验

**复核结论：确认存在。**

旧设计（`diagnostic-contract-design.md` §3）：

```ts
evidence_form?: "verbatim" | "paraphrase";  // paraphrase 不要求子串匹配
```

模型只要声明 `paraphrase`，就能写任何内容，服务端无法区分“真实概括”与“编造”。

修正见 `evidence-provenance-contract.md` §1–§2（四形式 + 服务端资格）。实验证据：D17-4。

### 3.4 诊断计划缺少语义有效性要求

**复核结论：确认存在。**

旧设计只做结构校验（字段闭合、id 唯一、引用有效）。规范 §7.1 的错误计划（正确指标写“知道 Python 是一种编程语言”、误区指标写“认为 Python 不支持列表”）能通过全部结构校验，但完全无法诊断目标误区。

修正见 `diagnostic-plan-quality.md` §2（三层检查）与 §3（四种生成权威方案）。**本轮明确不声称能自动做语义校验。**

---

## 4. 重读的 B2-A 文档

| 文档 | 行数 | 本轮用途 |
| --- | --- | --- |
| `final-report.md` | 240 | 能力结论与缺陷定位；本轮修正其 §18.3 / §19.4 的文献编号 |
| `diagnostic-capability-experiments.md` | 289 | D01–D10 的环境与结论；本轮 D11–D17 不重复 |
| `candidate-comparison.md` | 201 | B+C 选择理由；本轮 `candidate-design-revision.md` 沿用 |
| `diagnostic-contract-design.md` | 236 | **被修正的对象**；本轮 `diagnostic-contract-final.md` 取代 |
| `information-flow-design.md` | 315 | 14 条边；本轮 `information-flow-revision.md` 记录变化的 5 条 |
| `implementation-plan.md` | 241 | 14 项修改清单；本轮沿用并强调三处 |
| `literature-review.md` | 246 | L01–L14 编号总表（权威）；本轮全文复核以它为基准 |
| `real-model-evaluation-plan.md` | 207 | 48 样本与 E0/E1/E2；本轮重新核查并新增四类指标 |
| `acceptance-matrix.md` | 74 | G01–G25 的判定方式；本轮按 A1 的 G01–G25 重新判定 |

---

## 5. 本轮新增目录

```text
docs/e5/E5.2-B2-A1/
    baseline-audit.md                 本文件
    diagnostic-decision-rules.md      T02
    required-evidence-contract.md     T03
    evidence-provenance-contract.md   T04
    diagnostic-plan-quality.md        T05
    literature-fulltext-review.md     T06
    diagnostic-experiment-results.md  T07
    decision-tables.md                T08
    diagnostic-contract-final.md      T09
    candidate-design-revision.md      T10
    information-flow-revision.md      T10 配套
    cross-domain-validation.md        T03 跨学科
    real-model-evaluation-plan.md     T11
    implementation-plan.md            T10 落地
    risk-register.md                  R16–R28
    acceptance-matrix.md              G01–G25
    final-report.md                   十五问

    prototype/
        diagnostic-core.mts           纯函数原型
        fixtures.mts                  确定性 fixture
        run-experiments.mts           实验运行器

    assets/
        git/                          refs / status / production-changes
        literature/                   （本轮未新增原始响应，沿用 B2-A）
        fulltext-notes/               L10 / L07 / L14 全文笔记
        diagnostic-experiments/       D11-D17.json / summary.json
        decision-tables/              boolean / exhaustive / joint
        contract-tests/               （见 decision-tables）
        provider-input/               （本轮不调用 Provider，空）
        provider-output/              （本轮不调用 Provider，空）
        diagrams/                     （见 information-flow-revision.md 的文本图）
```

B2-A 的原有文档与实验产物全部保留，未覆盖。

---

## 6. 本轮的生产影响

```text
Production files changed = 0
```

依据：

1. 本轮只写 `docs/e5/E5.2-B2-A1/` 下的文件。
2. 原型脚本在 `docs/e5/E5.2-B2-A1/prototype/`，不在 `apps/learning-agent/src/`，不进入 `tsconfig` 的 `include`。
3. 原型不 import 任何生产模块（唯一例外是交叉验证身份算法时用 `npx tsx` 直接 import `misconception-identity.ts` 复算 id，**只读、不修改**）。
4. 本轮唯一的仓库外改动是在 `docs/e5/E5.2-B2-A/final-report.md` 修正两处文献编号——这是研究文档，不是生产代码。

提交前用以下命令复核：

```bash
git diff --name-only 4c21b7e HEAD -- apps/ electron/ package.json package-lock.json | wc -l
```

预期为 `0`。
