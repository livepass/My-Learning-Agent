# E5.1-R1 源码审查与缺陷复现

审查日期：2026-11-29
任务：E5.1-R1 学习行动执行安全与闭环验收补正 v1
结论口径：本报告只记录 R1 实际核查与复现结果，不改写 E5.1 历史验收结论。

---

## 1. 实际开发基准（A1）

| 项目 | 值 |
|---|---|
| 任务书给出的当前 main | `01d60a4c87c274f0496e4208954ed208e846e32e` |
| 本次 `git fetch origin --prune` 后的 `origin/main` | `8f9ccaedc2b1889b8aa9aa7f16534fdcdd5bbf07` |
| `origin/feat/e51-recommendation-action-loop` | `3f694c389cb41f9198edfb8d7cee3a53602d3f71`（未变化） |
| E5.1 HEAD（R1 父提交） | `3f694c389cb41f9198edfb8d7cee3a53602d3f71` |
| E5.1 Git Tree（复核） | `0c67f80bf96de30e016f1a16d60079b9328e18b3`（与任务书一致） |
| R1 开发分支 | `fix/e51-r1-action-execution-safety` |
| `git merge-base HEAD origin/main` | `3f694c389cb41f9198edfb8d7cee3a53602d3f71` |
| 工作区状态 | R1 改动未提交（16 个修改文件、4 个新增源码/测试文件、`docs/e5/E5.1-R1/` 资产） |

### 1.1 远程 main 变化的审查结论

`git fetch origin --prune` 显示 `01d60a4..8f9ccae main -> origin/main`。逐项审查：

```text
8f9ccae Merge pull request #28 from livepass/feat/e51-recommendation-action-loop
3f694c3 docs(e5.1): 归档验收材料与原始测试日志
2f3baed feat(learning): E5.1 学习建议驱动的个性化学习行动闭环
```

`01d60a4..origin/main` 的 54 个文件、6492 行新增**全部是 E5.1 自身的实现与材料**（即 PR #28 把 E5.1 合入 main），没有出现与 R1 无关的第三方改动或新的功能分支合并。`git diff --name-only` 命中的 `learning/` / `question*` / `PracticePage` / `LearnPage` 等文件，均是 E5.1 已审查过的实现文件。

因此：

- **不重新从 main 实现 E5.1**，仍以任务书指定的 E5.1 HEAD `3f694c3` 为 R1 父提交；
- 由于 `merge-base(HEAD, origin/main) = 3f694c3`，R1 分支相对最新 main 是「直线领先」，不存在需要 rebase 的分叉；
- R1 差异同时按两个基准比较：与 `3f694c3` 比较得到 R1 实际修改（16 修改 + 4 新增）；与 `origin/main` 比较时，结果相同（main 只多一个空合并提交，不含额外代码差异）；
- 本轮**未修改 main、未创建或合并 PR、未自动合并**。E5.1 合入 main 发生在 R1 开发期间，属于仓库既有状态变化，本报告如实登记，不把合并提交当作 R1 的实现。

### 1.2 原 E5.1 交付材料阅读（A2）

已阅读并作为实施前提：

```text
docs/e5/E5.1-source-audit.md
docs/e5/E5.1-design.md
docs/e5/E5.1-implementation-map.md
docs/e5/E5.1-acceptance.md
docs/e5/E5.1-learning-validation.md
docs/e5/E5.1-assets/
```

与 R1 直接相关的既有设计结论：

- `resolveLearningAction()`（`src/learning/action-context.ts`）已经用现有 `recommendNextLearningActions()` 重算推荐、校验课程与知识点归属；R1 复用它，不另建推荐规则。
- `POST /api/learner/action-context` 是只读的服务端行动上下文通道；R1 在出题边界复用其解析结果。
- `requestFingerprint` / replay 是出题幂等的唯一机制；R1 的门禁必须放在 replay 之后。
- `intent:"review"` 在 E5.1 中只是题目来源标记，到期资格由入口重读推荐判定（E5.1 验收报告 §7 第 2 条已登记为已知限制）。

---

## 2. 缺陷复现矩阵（A3）

复现一律使用确定性控制：deferred promise / 显式请求计数 / 真实 HTTP 状态码；不使用随机等待碰撞，不通过手工改正式学习数据制造违反业务契约的结论。

| 编号 | 定性 | 复现方式 | 修复前证据 | 结论 |
|---|---|---|---|---|
| F-01 | 已确认源码保护缺口 | `PracticePage.action-execution.test.tsx`：在用户确认后、重新读取行动上下文之前，用 deferred promise 改变推荐 | `assets/reproduction/F01-F02-action-execution-before.txt`（断言 `expected "spy" to not be called at all, but actually been called 1 times`） | **已复现**：旧 `actionData` 被直接送去出题 |
| F-02 | 已确认源码保护缺口，需确定性复现 | 同上，另在 `learningStore.init()` / 会话创建 / 出题返回后的异步边界切换会话与检查点 | 同上 | **已复现**：异步链未固定 `sessionId`，迟到结果可污染新页面 |
| F-03 | 已知历史契约限制，需 HTTP 复现 | `src/server.e51-r1-review-gate.test.ts`：真实服务进程 + 真实 HTTP + 真实存储 + 可计数模拟模型，直接提交 `intent:"review"` | `assets/reproduction/F03-review-bypass-before.txt`（4 个失败用例：`expected 200 to be 409`） | **已复现**：无证据 / 非 derived / 无日期 / 被拒请求仍返回 200 并生成题目 |
| F-04 | 已确认功能缺口 | `LearnPage.action-intent.test.tsx`：教学轮启动后查找「进行验证练习」入口 | `assets/reproduction/F04-verification-entry-before.txt`（`Unable to find role="button" and name /进行验证练习/`） | **已复现**：教学结束后没有保留原目标的后续入口 |

F-03 修复前通过的关键场景也一并记录（`F03-review-bypass-before.txt`）：R305/R306/R307 合法复习、R309 活跃误区不阻断、R310 跨课程拒绝、R313 普通练习、R314 幂等重放均**本来就通过**。这说明缺陷是「资格不符仍放行」，不是全盘失控；修复不得破坏这些既有语义。

F-04 复现同时确认：E5.1 已存在 `navigate("practice", { actionIntent })` 的可复用跳转机制与确认页组件，缺口是「教学→验证」的入口与目标保留，不需要新建练习流程。

### 2.1 修复前的门禁迭代记录

`assets/http/action-gate.txt` 与 `/tmp/r1-action-gate.log` 记录了服务端行动门禁实现过程中的一次中间失败（stale action 与跨课程声明返回 400 而非 409）。该问题在最终实现中已修正（客户端字段错误 400 / 服务端状态冲突 409 的语义区分），最终通过证据见 `assets/targeted-tests/targeted-final.txt` 与 `assets/full-suite/full-suite-final.txt`。保留原始失败日志，不删除、不改写。

---

## 3. 已排除风险

| 风险 | 核查依据 | 结论 |
|---|---|---|
| 新门禁破坏已出题请求的幂等恢复 | `generateAndCommitQuestion` 中 `validateRequest` 位于 replay 之后；`server.e51-r1-action-gate.test.ts` R110、`server.e51-r1-review-gate.test.ts` R314 | 已排除 |
| 把「没有推荐」解释为「禁止自主练习」 | `learning_action` 为可选字段；R109 / R313 明确验证无声明的普通练习仍允许 | 已排除 |
| 复习资格依赖推荐主动作 | 门禁只读 `reviewableState(state, now)`，与 `recommendNextLearningActions()` 的优先级无关；R309 验证 `active_misconception` 主推荐 + `review_due` also_matches 仍允许复习 | 已排除 |
| 误改正式复习资格业务语义 | `reviewableState()` 由 `recommendations.ts` 既有 `review_due` 判定原样提取；推荐层改为调用它 | 已排除（规则同源） |
| 自动把被拒复习降级成普通练习并调用模型 | 门禁失败返回 409 并结束请求，无 fallback；R312 断言 `providerCalls` 不变、无新题目 | 已排除 |
| 一次正确作答自动解除误区 | 未修改 `evidence-adapter.ts` / `state-engine.ts` / `applyEvidenceToLinkedMisconception()`；模拟模型返回 `partial` 时状态仍按既有证据规则更新 | 已排除，详见 §6 限制登记 |
| 跨课程身份防线缺失 | E5.1 已有 `checkConceptScope` + 会话课程绑定；R310 修复前即通过，R1 只补 `actionSessionCourseMatches()` | 已排除（既有机制） |

---

## 4. 服务端正式复习资格现状（R1-03 前置核查）

### 4.1 修复前

- `intent:"review"` 在 `parseQuestionRequest()` 中只被校验为字面量 `"review"`，随后写入题目来源标记；服务端**没有**对知识状态做资格判定。
- 到期资格由前端入口重读推荐 + `web/src/utils/review-eligibility.ts` 判定，属于客户端防线，可被直接 HTTP 请求绕过（F-03 已复现）。
- 推荐层 `candidateFor()` 中的 `review_due` 匹配条件是：`reviewAt <= asOf && evidenceCount > 0 && !provenanceLimited(state)`。这是全仓库唯一的权威资格语义来源。

### 4.2 规则核对

历史规则摘录与本仓库最新源码核对一致：

```ts
// src/learning/review-eligibility.ts（R1 提取后）
export function reviewableState(state, asOfMs) {
	if (!state) return false;
	if (traceableEvidenceCount(state) === 0) return false;
	if (state.origin !== "derived" || state.provenance_unknown === true) return false;
	const due = reviewDueAtMs(state);
	return due !== undefined && due <= asOfMs;
}
```

保留的五项要求：可追溯证据 ≥ 1、`origin === "derived"`、`provenance_unknown !== true`、`review_due_at` 可解析、`review_due_at <= now`。

**未新增**任何产品未定义的要求：不要求 `review_due` 标签、不要求掌握度阈值、不要求没有活跃误区、不要求固定证据数量、不要求完成课程任务。状态标签（`learning` / `stable` / `misconception` / `review_due`）不参与判定。

### 4.3 修复后

- 规则提取到 `src/learning/review-eligibility.ts`，`recommendations.ts` 与出题门禁共同调用 `reviewableState()`，不存在第三套规则。
- 门禁 `validateRequest` 位于 `src/server/routes/sessions.ts`，在 `generateAndCommitQuestion()` 的 replay 之后、模型调用与 commit 之前执行；失败返回 409（资格不符 / 行动失效）或 503（画像不可读）。
- 前端 `web/src/utils/review-eligibility.ts` 的展示语义未改（E4.9i 冻结边界保持不变）。

---

## 5. 既有机制复用方案

| 既有机制 | 复用位置 | R1 中的用途 |
|---|---|---|
| `POST /api/learner/action-context` | `PracticePage.tsx` 点击时重读、`LearnPage.tsx` 点击时重校验 | 执行前重新计算推荐，判断行动是否仍成立 |
| `resolveLearningAction()` | `sessions.ts` 的 `validateRequest` | 出题边界复用同一推荐解析，拒绝失效/变化/跨课程行动 |
| `parseLearningActionIntent()` | `question-request.ts` | 严格解析结构化行动声明，拒绝 `learn` / `review` / 概念不匹配 / action+reason 不匹配 |
| `actionSessionCourseMatches()` | `sessions.ts` | 声明行动与会话课程一致性校验 |
| `requestFingerprint` / replay | `question-request.ts` / `question-service.ts` | `learning_action` 进入指纹；门禁放在 replay 之后保护幂等恢复 |
| `learningStore.generate({ sessionId })` | `PracticePage.tsx` | 显式固定目标会话，避免迟到响应写入新会话 |
| `ReviewRequestContext` / `reviewScopeProblem()` / `reviewRevisionProblem()` 设计范式 | `PracticePage.tsx` 的 `actionTicketRef` / `scopeProblem()` / `revisionProblem()` | 复用正式复习已有的并发保护结构，不新建平行实现 |
| `navigate("practice", { actionIntent })` | `LearnPage.tsx` → `PracticePage.tsx` | 教学到验证练习的最小跳转 |
| 正式证据写入后的推荐刷新 | 既有评分/证据链 | 验证练习产生真实证据后沿用既有刷新路径 |

明确**未复用/未新建**：没有第二套推荐算法、没有新的持久化表、没有新的资格规则、没有新的证据契约、没有远程事务回滚。

---

## 6. 已登记的限制（不因修复而消失）

1. 真实模型 Provider `bailian` 返回 `HTTP 403`，真实教学效果验证未执行（`REAL_MODEL_VALIDATION_NOT_EXECUTED`，见 `assets/model/real-model-check.txt`）。
2. 正式练习证据适配器目前无法携带合法的 `misconception_id`，因此验证练习**可以**针对原知识点产生真实证据并触发既有状态/建议更新，但**不能**据此宣称原误区已修复。本轮未改变 L1 证据契约，也未新建误区解除规则；如需证据结构变更，列为后续独立研发事项。
3. 浏览器脚本的场景编号与任务书 §9.4 编号并非一一对应；部分并发/错误提示场景由确定性 jsdom 测试覆盖而未单独留浏览器截图，详见 `browser-validation.md` 的映射与未执行清单。
4. 远程 main 在 R1 期间已合入 E5.1（PR #28），本轮不创建或合并 PR，最终状态为等待独立终审。
