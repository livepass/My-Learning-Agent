# B3 架构比较、证据资格契约与状态策略

> 原型：`scripts/e52-b3-readiness/{qualify,machine,types}.ts`。不接入生产，不改生产代码。

## 1. 三种接入方式

### 方案 A：直接复用普通学习证据

在 `buildEvidenceFromAssessment` 产出的 evidence 上加 `misconception_id`，复用 `applyEvidenceToLinkedMisconception`。

| 维度 | 评估 |
|---|---|
| 代码改动 | 最小（`evidence-adapter.ts` 加一个字段 + 一个资格前置） |
| 语义冲突 | **严重**：生产函数把 `incorrect/partial` 映射为 `active`，把无引导 `correct` 映射为 `repairing`，**永远到不了 `resolved`**。要修「修复」就得改这个函数，而它同时服务普通学习路径 |
| 重复推进 | 现有 `applyEvidenceToLinkedMisconception` 按 `evidence_id` 幂等，但同一 attempt 若被普通路径与专项路径各写一次，就会推进两次 |
| 状态语义 | 普通评分结果直接决定目标误区状态——正是任务书禁止的耦合 |
| 结论 | **不采用**。E03 的反事实证明了它会带来语义冲突（§3） |

### 方案 B：同一学习事件保存独立专项信息（推荐）

保留普通评分字段与原知识状态处理；在同一事件里增加一个**最小、经资格校验的**专项摘要（`misconception_id` + `verdict` + `qualification` + `attempt_id`），由专用迁移函数消费。普通 `result` 永不直接决定误区状态。

| 维度 | 评估 |
|---|---|
| 代码改动 | 中：新增 `misconception_evidence` 字段（可选）+ 一个迁移函数 + 一个资格函数 |
| 数据迁移 | 无：旧事件无该字段，按「未关联」处理 |
| 事件机制兼容 | 高：仍是同一个 `LearningEvent`，走同一 `recordEventAndUpdateProfile` 单一写入者 |
| 重复存储 | 只多存 `misconception_id / verdict / qualification / attempt_id`（约 100 字节），不复制引文与指标 |
| 避免重复推进 | 高：`attempt_id` 唯一，迁移函数按它去重 |
| 隐私 | 低风险：不存引文、不存 answer hash、不存指标 id |
| 历史重放 | 高：与普通 evidence 同源，重建时一起重放 |
| 中断恢复 | 高：复用现有去重与投影 |
| 手动修改兼容 | 高：沿用 `manual.status.at_seq` 规则 |
| 扩展成本 | 低：新指标只需扩展资格函数，不改存储 |
| 结论 | **选择方案 B** |

### 方案 C：独立专项认知事件

用现有事件日志登记一个 `misconception_diagnosis` 类型的新事件，通过 `attempt_id` 绑定原作答。

| 维度 | 评估 |
|---|---|
| 代码改动 | 大：新事件类型 + 新投影分支 + 新去重键 + 新重放规则 |
| 事件机制兼容 | 中：事件日志支持多类型，但每种类型都要在 `projection.ts` 单独处理 |
| 重复存储 | 高：作答内容已在普通 evidence，专项事件再存一次 verdict 与时间 |
| 事务一致性 | 需要保证两个事件同时成功或同时失败——现有 `recordEventAndUpdateProfile` 一次写一个事件 |
| 历史重放 | 中：乱序时两类事件需要合并排序 |
| 结论 | 不采用：收益（类型清晰）小于成本（事务、重放、去重都要新写） |

### 比较汇总

| # | 维度 | A | B | C |
|---|---|---|---|---|
| 1 | 代码改动 | 小（但危险） | 中 | 大 |
| 2 | 数据迁移 | 无 | 无 | 需新事件类型 |
| 3 | 事件机制兼容 | 高 | 高 | 中 |
| 4 | 重复存储 | 无 | 极小 | 高 |
| 5 | 避免重复推进 | **低** | 高 | 中 |
| 6 | 隐私风险 | 低 | 低 | 低 |
| 7 | 历史重放 | 高 | 高 | 中 |
| 8 | 中断恢复 | 高 | 高 | 中 |
| 9 | 手动修改兼容 | 高 | 高 | 高 |
| 10 | 扩展成本 | 低 | 低 | 高 |

## 2. 证据资格契约 `qualifyMisconceptionEvidence`

输出七类：`eligible_independent_positive | eligible_guided_positive | eligible_negative | partial | insufficient | conflicting | invalid`。

判定顺序（短路，第一个失败项决定类别与理由）：

| 步骤 | 检查 | 失败类别 |
|---|---|---|
| 1 | `learner_id / course_id / concept_id / misconception_id / attempt_id` 存在 | `invalid` |
| 2 | `answer_sha256` 是 64 位十六进制 | `invalid` |
| 3 | 未被撤销 | `invalid` |
| 4 | 计划题目 = 作答题目，计划目标 = 该误区 | `invalid` |
| 5 | 尝试课程 = 记录所属课程（记录无课程也拒绝） | `invalid` |
| 6 | 无实质冲突、无未解决矛盾 | `conflicting` |
| 7 | verdict 为 `insufficient_evidence` → `insufficient`；`partial` → `partial` | — |
| 8 | verdict 为 `misconception_present` → `eligible_negative`（**提示状态无关**） | — |
| 9 | 提示快照缺失 → `insufficient`（正向证据无法证明独立性） | `insufficient` |
| 10 | 答案已揭示 → `eligible_guided_positive` | — |
| 11 | 有提示 → `eligible_guided_positive` | — |
| 12 | 同题同版本同答案已提交过 → 不计新观察 | — |
| 13 | 其余 → `eligible_independent_positive` | — |

**负证据为什么不受提示影响**：提示不会凭空造出一个误区；带提示的失败仍然是失败。这一点在风险回放中发现（初版把缺失提示的负证据也降级，导致 `M_EN_01-Q_EN_02-A03` 被误当成「证据不足」），已修正。

### G01–G04 覆盖

| 要求 | 实现 | 无法实现的部分 |
|---|---|---|
| G01 身份资格 | 全部服务端字段；模型声明的身份不进入 | — |
| G02 独立作答资格 | `hint_level`、`answer_revealed`、`exposure_ids`、重复提交、同题同版本 | **不同题目是否同源/改写**：无字段可判 |
| G03 语义资格 | 结构合法、引文真实（子串）、目标相关（指标归属）、无未解决矛盾 | **语义充分性**：离线不可判，标 `NOT_ASSESSED_OFFLINE` |
| G04 迁移资格 | 只能确认「不同题目」 | **迁移能力不可确认**：无 transfer 字段 |

**保守策略**：无法判断时一律 `insufficient` 并记录原因，不猜测。

## 3. P0-current 与 P0-linked（E02/E03）

用**生产函数** `applyEvidenceToLinkedMisconception` 在内存画像上运行（`assets/linked-counterfactual.json`）：

| 场景 | 初始 | P0-current | P0-linked（生产规则） |
|---|---|---|---|
| 普通正确但专项有误区 | active | active | active |
| 普通错误但专项正确理解 | active | active | repairing |
| 普通部分正确、专项证据不足 | active | active | active |
| 提示后普通正确 | active | active | repairing |
| 已修复后无关知识错误 | resolved | resolved | **repairing** |
| 已修复后普通正确 | resolved | resolved | **repairing** |
| 同一知识点两个误区 | active | active | 只动一个 |
| 手动状态后重放旧证据 | resolved | resolved | 保持 resolved |

**三个必须记下的结论**：

1. P0-current 确实不改任何状态——B2 隔离成立。
2. P0-linked 的「已修复后无关知识错误」把 `resolved` 拉回 `repairing`：生产规则只要 evidence 是 `incorrect/partial` 就置 `active`，**不区分无关错误与目标误区错误**。这是方案 A 的直接危害。
3. 生产规则**永远到不了 `resolved`**，也从不写 `stale`——它只能推进到 `repairing`。

## 4. 状态迁移矩阵（H02）

状态 × 证据类型。`—` 表示不变。

| 证据 | active | repairing | resolved | stale |
|---|---|---|---|---|
| 独立正确理解（第 1 次） | → repairing | — | — | — |
| 独立正确理解（第 2 次，不同题） | → resolved（P2） | → resolved | — | — |
| 提示后正确理解 | → repairing | — | — | — |
| 答案揭示后正确 | — | — | — | — |
| 明确目标误区 | — | → active | → active | → active |
| 部分理解 | — | —（暂停周期） | — | — |
| 证据不足 | — | — | — | — |
| 无效诊断 | — | — | — | — |
| 矛盾证据 | — | — | — | — |
| 无关知识错误 | — | — | — | — |
| 已撤销证据 | 不计入 | 不计入 | 不计入 | 不计入 |

**验证进度**放在派生结构 `RepairCycle`（`independent_positives / last_reset / transfer_verified / level`），**不新增状态枚举**。

## 5. 反向证据处理（H03）

| 方案 | 行为 | 场景 I16（正-负-正） |
|---|---|---|
| `cumulative` | 正确证据终身累计 | **resolved**（错误关闭） |
| `reset` | 任何负证据清空周期 | repairing |
| `cycle`（推荐） | 只有**明确目标误区**才重启周期；部分理解/证据不足只暂停 | repairing |

测试断言：`cumulative` 会在「独立正确 → 明确误区 → 独立正确」时错误关闭；`cycle` 不会。部分理解与证据不足**不采用与明确误区相同的重置规则**。

## 6. 误区复现入口（H04）

审查 `repair-target.ts`：

- `repairable(item)` 只接受 `active` / `repairing`（`repair-target.ts:89`）。
- `resolved` / `stale` 会被 `not_repairable` 拒绝——**无法生成正式验证题**。

回答任务书的五问：

1. **已修复误区如何获得复核证据？** 目前**没有路径**。`resolved` 误区不能成为 `repair_target`，普通出题也不带目标误区。
2. **是否存在历史专项题或正式复习入口？** 没有。`review-eligibility.ts` 按知识点到期时间推荐，不按误区。
3. **普通作答能否提供可信复现证据？** 不能：普通证据不带 `misconception_id`，且普通题不绑定目标误区。
4. **是否需要独立 verification / review 入口？** **需要**。B3 要能对 `resolved` 误区生成一道绑定该目标的验证题，否则 `resolved` 永远不会再被检验。
5. **如何避免放宽 B1 身份保护？** 验证入口必须走同一个 `resolveRepairTarget`，只是把 `repairable` 放宽到 `resolved`/`stale`——这是一处**需要显式决定**的改动，本轮不改。
6. **无关知识错误如何避免导致复现？** 只有绑定目标的验证题产生的负证据才算；普通题的负证据不算（方案 B 的资格函数已强制要求 `misconception_id`）。

**结论**：复现入口是 B3 的**前置依赖**，当前缺失。缺它，`resolved` 只能靠人工改回 `active`。

## 7. 最终策略选择

**P2 + `cycle`**：

- 两次**不同题目**的合格独立正确理解；
- 中间不得存在未处理的明确目标误区（`cycle` 模式下负证据重启周期）；
- 第一次独立正确进入 `repairing`，第二次 `resolved`；
- 提示后正确只进 `repairing`，永不 `resolved`；
- 无关错误、部分理解、证据不足不改变状态。

**P3 不可生产**：没有可信迁移来源（`transferProvable()` 恒为 false），任何 P3 结论都只能是合成的。

**P1 仅作对照**：单次正确即关闭，违反安全约束（测试断言其在 5 个场景上错误关闭）。
