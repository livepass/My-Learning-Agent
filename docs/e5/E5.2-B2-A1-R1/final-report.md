# E5.2-B2-A1-R1 最终报告

审查对象（规范指定的 main 基线）：`4c21b7e4777951f46935b4df03ce8595f17102de`（tree `0bf68209`）。
A1 研究基线（本轮起点）：`2ab059eb5152d92b63274317f70f6bc663b99586`（tree `96febd9`）。
分支：`research/e52-b2-diagnostic-assessment-design`。
本轮性质：研究 + 原型修正，**不改生产代码**。

---

## 1. 发现了什么缺陷

**`positive_progress` 没有限定侧别。**

`docs/e5/E5.2-B2-A1/prototype/diagnostic-core.mts:489`：

```ts
const positiveProgress = qualified.some(
	(item) => item.judgment === "supported" && item.provenance === "qualified",
);
```

只要一条判定是“有资格的 supported”，不论它来自正确理解侧还是误区侧、不论它属不属于任何证据组，都会把 `positive_progress` 置为 true。

后果：一份**没有任何正确理解证据**、只体现了一条**不属于任何组**的非关键误区表现的作答，会落到第 4 级，被判 `partial_understanding`。这既高估理解，也把“仍有误区表现”写成了“部分进步”。

复现：`assets/experiments/a1-defect-reproduction.json`（A1 → `partial_understanding`，R1 → `insufficient_evidence`，`defect_confirmed: true`）。

## 2. 为什么 A1 的证明没发现它

A1 有两层证明：8 行布尔空间、64 行判定空间。两层都**不能**发现这个缺陷：

- 布尔空间证明的是“给定三个布尔量，verdict 唯一”，它假设三个量本身是对的；
- 64 行判定空间用的 3 指标结构里，每个指标都恰好属于一个组，`m_sig` supported 时 signature 组同时满足，verdict 在第 2 级就被截走，永远走不到第 4 级。

缺陷需要一个“**不属于任何组的误区指标**”才能暴露。这正是 R01 的构造。

## 3. 修正后的定义

```text
positive_progress = true
  当且仅当存在至少一条判定同时满足：
    side === "correct_understanding"
    judgment === "supported"
    provenance === "qualified"
    所属组 purpose ∈ { required_correct_understanding, supporting_correct_understanding }
```

`basis.positive_sources` 记录具体是哪几条指标产生的进展，只可能含正确侧 id。

完整定义与逐条理由见 `diagnostic-evidence-qualification.md`。

## 4. R01–R08 的结果

8 个用例全部符合期望（`assets/experiments/R01-R08.json`）：

| 用例 | 构造 | verdict |
| --- | --- | --- |
| R01 | 只有非关键误区指标 `m_aux` supported（合格引文） | `insufficient_evidence` |
| R02 | 只有 2 个必要组中的 1 个满足 | `partial_understanding` |
| R03 | 只有 signature 组满足 | `misconception_present` |
| R04 | 两个必要组 + signature 组都满足 | `misconception_present` |
| R05 | 两个必要组满足，signature contradicted | `correct_understanding` |
| R06 | 必要指标以 paraphrase 形式 supported | `insufficient_evidence` |
| R07 | 只有辅助正确组满足 | `partial_understanding` |
| R08 | 必要指标 contradicted，其余 not_observed | `insufficient_evidence` |

三对成对用例固定了边界的两端：R01/R07（误区侧不驱动 vs 正确侧驱动）、R02/R05（必要组不全 vs 全满足）、R03/R04（正确证据不能覆盖 signature）。

## 5. 回归结果

| 检验 | 结果 |
| --- | --- |
| 布尔空间 8 行 | 全覆盖，每行唯一 verdict |
| 判定空间 64 行 | 16 / 12 / 9 / 27，与 A1 完全一致，无拒绝、无第二 verdict |
| D00 / D11–D15 | 6/6 与 A1 一致 |
| D16 M1/M2 | 身份可复算；5 组交叉与 A1 一致 |
| D17 引文八种情形 | 8/8 与 A1 一致（含 D17-2 的已知能力边界） |
| 非法输入 X-* | 9/9 |
| 运行时 schema S00–S15 | 16/16 |

**R1 没有改变任何既有结论。** 它只在“误区侧指标不属于任何组”这一 A1 未覆盖的形态上改变了行为。

## 6. 运行时校验

A1 的 `validatePlan(plan: DiagnosticPlan | undefined)` 只在编译期起作用；`null as DiagnosticPlan` 完全合法。R1 改为 `validatePlan(input: unknown)`，覆盖规范列出的 12 类情形，另加三项 A1 未覆盖的：

- 缺必要组（S13）；
- 悬空引用（S14）；
- 正确理解指标不属于任何组——死指标（S15）。

15 条用例全部按期望拒绝，`S00` 断言两份基线计划仍能通过（防止校验过严）。详见 `runtime-schema-validation.md`。

## 7. 八条结论落到了哪里

| # | 结论 | 主要落点 |
| --- | --- | --- |
| 1 | `positive_progress` 只来自正确理解侧 | `diagnostic-decision-rules.md` §2.2；`required-evidence-contract.md` §7.1；`diagnostic-contract-final.md` §2.3 |
| 2 | 误区侧辅助指标不能驱动 partial | 同上三处；R01 |
| 3 | signature 证据优先 | `diagnostic-decision-rules.md` §3.5；`diagnostic-contract-final.md` §3 F3 |
| 4 | `correct_understanding` 要求全部必要组满足 | `required-evidence-contract.md` §7.2；R02/R05 |
| 5 | 没观察到误区 ≠ 已纠正 | `diagnostic-decision-rules.md` §5；`diagnostic-contract-final.md` §7；R08 |
| 6 | paraphrase / model_inference 不能单独支撑确定诊断 | `diagnostic-contract-final.md` §3 F4；`final-report.md`（A1）§6；R06 |
| 7 | `correct_understanding` ≠ `resolved` | `diagnostic-contract-final.md` §7（原有，R1 加强） |
| 8 | 诊断不直接修改学习者状态 | `diagnostic-contract-final.md` §7（原有，R1 加强） |

逐份文档的具体章节见 `contract-freeze.md` §2。

## 8. 验收

G01–G12 全部 `PASS`（`acceptance-matrix.md`）。N01–N08 为 `NOT_VERIFIED`，全部与真实模型行为有关，本轮无法回答。

## 9. 生产代码

```powershell
git diff --name-only 4c21b7e4777951f46935b4df03ce8595f17102de HEAD -- apps/ electron/ package.json package-lock.json
```

返回 0 行。本轮全部改动位于 `docs/` 下。

## 10. 明确不作的主张

1. 不主张“诊断机制已验证”。全部判定是确定性 fixture。
2. 不主张“修正后的 `positive_progress` 在真实数据上就是对的”。它只是语义上正确、可审计、有定点检验。
3. 不主张“R01 的触发形态在真实模型下常见”。没有数据。
4. 不主张“运行时校验保证了计划有诊断价值”。它只保证结构合法。
5. 不主张“引文校验保证了诊断正确”。D17-2 已复现反例。
6. 不主张“可以直接进入生产实现”。

---

## 最终状态

```text
E52_B2A1_R1_PASS
DIAGNOSTIC_CONTRACT_FROZEN
READY_FOR_E52_B2_IMPLEMENTATION_REVIEW
```

三条同时成立，含义不同：

- `E52_B2A1_R1_PASS`：G01–G12 全部 `PASS`，R01–R08 与 15 条运行时 schema 用例全通过，既有结论无回归。
- `DIAGNOSTIC_CONTRACT_FROZEN`：`positive_progress` 的来源、三个布尔量、五级阶梯、运行时校验与审计字段全部固定；任何放宽都构成契约破坏。
- `READY_FOR_E52_B2_IMPLEMENTATION_REVIEW`：设计可供独立审查；**不等于**批准实现，也不等于机制已验证。

**不采用** `E52_B2A1_R1_NOT_PASS`：本轮要求的六项修正全部完成并有可执行证据，缺陷已复现并修复，回归无变化。

---

## 交付回执

### Git

| 项 | 值 |
| --- | --- |
| Branch | `research/e52-b2-diagnostic-assessment-design` |
| 规范基线 | `4c21b7e4777951f46935b4df03ce8595f17102de`（tree `0bf68209`） |
| A1 基线 | `2ab059eb5152d92b63274317f70f6bc663b99586`（tree `96febd9`） |
| Commit SHA | `64acf5650f174451e0d1f6d27ff576fccf3b1c55` |
| Git Tree SHA | `2ab29eadfa0c782b840a3d4584eefab2607d21a9` |
| 说明 | 上述 SHA 指向证据提交本身；本文件记录 SHA 的这一行由随后的绑定提交写入（提交无法自引用自身 SHA） |
| Production files changed | **0** |
| PR / main | 未创建 PR，未修改 `main` |

### 实验

```text
41 个用例 / 57 条断言 / 0 失败
R01–R08 定点用例 8/8
运行时 schema 用例 S00–S15 16/16
64 行判定空间：16 / 12 / 9 / 27
A1 缺陷复现：confirmed
```

### 文档

| 文件 | 内容 |
| --- | --- |
| `baseline-audit.md` | Git 基准、缺陷源码定位、A1 为何没发现 |
| `defect-reproduction.md` | D-01 的完整复现 |
| `diagnostic-evidence-qualification.md` | 修正后的 `positive_progress` 定义与理由 |
| `runtime-schema-validation.md` | 15 类运行时校验与两处刻意保留的宽松 |
| `experiment-results.md` | R01–R08、回归、布尔/判定空间、断言总表 |
| `contract-freeze.md` | 六条推论、五份文档落点、实现阶段必须补的 7 项 |
| `acceptance-matrix.md` | G01–G12、N01–N08 |
| `final-report.md` | 本文件 |

### 原型与产物

```text
prototype/diagnostic-core.mts          修正后的判定核心
prototype/fixtures.mts                 确定性 fixture（与 A1 一致）
prototype/run-experiments.mts          主运行器
prototype/reproduce-a1-defect.mts      只读导入 A1 的缺陷复现脚本

assets/experiments/R01-R08.json
assets/experiments/a1-defect-reproduction.json
assets/experiments/regression-D11-D17.json
assets/experiments/summary.json
assets/decision-tables/boolean-space.json
assets/decision-tables/exhaustive-judgment-space.json
assets/decision-tables/joint-matrix.json
assets/contract-tests/schema-tests.json
assets/contract-tests/assertions.json
assets/git/refs.txt
```

### 本轮到此为止

不开始 E5.2-B2 生产实现。不创建 PR。不修改 `main`。
