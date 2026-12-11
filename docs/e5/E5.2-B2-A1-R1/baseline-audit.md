# 基准审查

本轮性质：研究 + 原型修正，**不改生产代码**。

## 1. Git 基准

| 项 | 值 |
| --- | --- |
| 规范指定的 main 基线 | `4c21b7e4777951f46935b4df03ce8595f17102de`（tree `0bf68209cc318d9f5b18ad104b09e68bd5b3e386`） |
| A1 研究基线（本轮起点） | `2ab059eb5152d92b63274317f70f6bc663b99586`（tree `96febd97efab92ba3b4ce67f26c811daed570458`） |
| 分支 | `research/e52-b2-diagnostic-assessment-design` |
| 本地 `main` ref | `19e16e41`，落后于 `origin/main`，未用于任何判定 |

`git merge-base --is-ancestor 4c21b7e 2ab059e` 返回 0：A1 研究提交建立在本轮规定的 main 基线之上。

原始记录：`assets/git/refs.txt`。

## 2. 本轮起点是什么

`docs/e5/E5.2-B2-A1/` 是本轮之前的研究轮，它交付了：

- 五级优先级判定阶梯（`diagnostic-decision-rules.md` §2.3）；
- 三个布尔量（`signature_satisfied` / `all_required_satisfied` / `positive_progress`）；
- 证据资格契约（`evidence-provenance-contract.md`）；
- 35 个用例、35 条断言的独立原型（`prototype/`）；
- 17 份文档、G01–G25 全部 `PASS` 的验收矩阵。

**A1 的最终状态是 `E52_B2A1_REVIEW_PASS`，不是“已验证”。** 本轮不推翻这些结论，只修正其中一处判定来源。

## 3. 本轮要修正的问题

### 3.1 规范原文

> `positive_progress` 目前会把误区侧的 `supported` 也算作正面进展，可能把一份没有任何正确理解证据的作答误判为 `partial_understanding`。

### 3.2 源码定位

`docs/e5/E5.2-B2-A1/prototype/diagnostic-core.mts:489`：

```ts
const positiveProgress = qualified.some(
	(item) => item.judgment === "supported" && item.provenance === "qualified",
);
```

条件只有“`supported` + `qualified`”，**没有限定 `side`，也没有限定该指标属于哪个组**。因此：

- 误区侧指标 `supported` → 计入 `positive_progress`；
- 不属于任何组的误区指标 `supported` → 同样计入。

`derive()` 的注释（同文件 :487）写的是“任何一侧出现**有资格**的 supported 观察”，说明这是当时的**有意设计**，不是笔误。它错在语义：`positive_progress` 字面含义是“学习者在正确方向上前进”，而“表现出误区”不是前进。

### 3.3 为什么这条缺陷没有被 A1 的证明发现

A1 的互斥性证明分两层（`E5.2-B2-A1/diagnostic-decision-rules.md` §3）：

1. **布尔空间 8 行**：给定三个布尔量，判定唯一。
2. **判定空间 64 行**：给定合法判定向量，能算出三个布尔量。

第 1 层与“布尔量算得对不对”无关——它假设三个量已经是正确的。第 2 层用的计划是 3 指标结构（1 必要正确 / 1 辅助正确 / 1 关键误区），**每个指标都恰好属于一个组**。在这个结构里，“误区侧 supported”必然同时满足 signature 组，于是 verdict 先被第 2 级截走，永远走不到第 4 级。缺陷因此不可见。

要暴露它，必须构造一个**不属于任何组的误区指标**——这正是 R01 的用途。

## 4. 规范要求的其余四项修正

| 规范条款 | 要求 | 本轮处理 |
| --- | --- | --- |
| §3.1 | `positive_progress` 只取正确理解侧、属于必要/辅助正确组的合格正面证据 | 已修正，见 `diagnostic-evidence-qualification.md` §1 |
| §3.2 | 必要正确 supported → 推进 partial；辅助正确 supported → 推进；非关键误区 supported → **不**推进 | 已实现，R01/R02/R07 定点检验 |
| §3.3 | 新增 R01–R08，含完整原始材料 | 已实现，见 `experiment-results.md` |
| §3.4 | 重跑布尔空间、64 判定向量、D11–D17、引文异常、M1/M2 身份 | 已执行，57 条断言全通过 |
| §3.5 | 计划校验改为运行时 schema 校验，不得只依赖 TypeScript | 已实现，见 `runtime-schema-validation.md` |
| §4 | 五份 A1 文档补充八条结论 | 已更新，见 `contract-freeze.md` §2 |

## 5. 生产代码未改动

本轮所有改动位于 `docs/` 下。核验命令：

```powershell
git diff --name-only 4c21b7e4777951f46935b4df03ce8595f17102de HEAD -- apps/ electron/ package.json package-lock.json
```

结果为空（0 行）。提交后复核记录写入 `assets/git/production-changes.txt`。

## 6. 本轮不做的事

1. 不开始 E5.2-B2 生产实现。
2. 不创建 PR，不修改 `main`。
3. 不引入真实模型调用。
4. 不改变 A1 已冻结的其余契约（五级阶梯、三个布尔量的含义、资格规则、拒绝码）。
