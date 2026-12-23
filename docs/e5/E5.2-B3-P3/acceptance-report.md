# E5.2-B3-P3 误区诊断状态一致性与证据可靠性修复

## 结论

**PASS**：三条已观察缺陷全部复现并修复；四种策略、增量/批量/重建/重启六条路径在固定种子下达到同一状态；全量测试与构建通过。

## 1. 已确认缺陷

三条缺陷均在纯折叠层与真实存储路径上独立复现（先写失败测试，再改生产代码）。

### P01 未知指纹参与“不同题目”判定（顺序相关）

修复前，`independent_positive` 遇到 `item_key === null` 时：

- 若周期为空，写入 `unknown:${event_id}` 并把状态推进到 `repairing`；
- 若周期非空，则拒绝该行。

因此：

| 顺序 | 修复前结果 |
| --- | --- |
| 未知指纹正确 → 已知指纹 B 正确 | `cycle_items = ["unknown:evt_1", "stem:known"]`，`suggest` 下产生 `proposed_resolved` |
| 已知指纹 B 正确 → 未知指纹正确 | `cycle_items = ["stem:known"]`，无提案 |

未知指纹借 `event_id` 冒充了“第二道不同题目”，且两种顺序结论互相矛盾。

复现证据（`apps/learning-agent/src/shared/misconception-fold.test.ts`）：

```
AssertionError: repairing: expected [ 'unknown:evt_1', 'stem:known' ] to deeply equal [ 'stem:known' ]
```

### P02 关闭建议不随目标负证据清除

修复前 `proposed` 是循环内累加的局部变量：

```
独立正确 A → 独立正确 B → 目标误区重新出现
```

返回 `status=active`，同时 `proposed_status="resolved"`：

```
AssertionError: suggest: expected 'resolved' to be undefined
```

即 `active` 状态携带了已失效的关闭建议；增量的续跑折叠（从存储的 status/cycle 恢复，不保存 proposal）与一次性全量折叠结论也不一致。

### P03 完整性错误位置记录为前一条

修复前 `applyDiagnosisTransition` 用

```ts
const boundary = storedBoundary ?? (result.fail_closed ? result.folded_through_seq : undefined);
```

而 `folded_through_seq` 是“最后成功折叠的位置”。第 2 条摘要校验失败时游标停在 1，于是 `integrity_error_seq` 被写成 1——与 `applied_seq` 相同，两者语义被混用。

## 2. 已修复缺陷

### 2.1 `shared/misconception-fold.ts`

- `DIAGNOSIS_STATE_RULE_VERSION` 升到 **2**，并在文件头记录三条规则变更。
- P01：无指纹的独立正确**仍可**把 `active`/`stale` 推进到 `repairing`（保留既定规则），但不写入 `unknown:` 键，也绝不回退到 `event_id`/`question_id`/`attempt_id`；它只进入 `ignored` 并推进游标（该行确实被处理过）。
- P02：`proposed_status` 改为**由最终状态推导**：

  ```ts
  const proposed = atLeast(policy, "suggest") && status === "repairing" && cycle.items.length >= 2
    ? "resolved" : undefined;
  ```

  目标负证据重启周期 → `status=active` → 不再携带过期提案；续跑折叠与全量折叠因此一致。
- P03：返回值新增独立字段 `integrity_error_seq`，与 `folded_through_seq` 分开上报。

### 2.2 `memory/learner/state-engine.ts`

- 边界改为读取折叠函数的独立上报：`storedBoundary ?? result.integrity_error_seq`，不再借用游标。
- `applied_seq` 继续表示“最后成功处理的位置”，首条损坏时记录为 1 且 `applied_seq=0`。

### 2.3 `memory/learner/projection.ts`

- `PROJECTION_RULE_VERSION` 升到 **4**：旧版本游标无法说明其状态是否用了旧规则，必须整体重建（丢弃派生 `diagnosis_state`，从原始账本重折）。
- 新增唯一规则来源 `withoutStaleClosureProposal(item)`：人工写入状态后清除已失效的提案。

### 2.4 `memory/learner/profile-store.ts`（历史兼容的关键点）

规则版本升级会走全量重建分支。修复前该分支无条件调用 `freezeLegacyManualBaseline`，会把**所有派生误区状态**在当前水位冻结成“人工所有”，随后的重建反而忽略本该重新推导的历史。现在只在 `legacy_upgrade` 或画像尚无投影游标时冻结。

### 2.5 `memory/learner/profile-updater.ts` 与 `server/routes/learner.ts`

两条人工写入路径（显式 profile 更新、`PATCH /api/learner/profile/misconceptions/:id`）都改用 `withoutStaleClosureProposal`，避免路由与更新器各写一套。

未删除任何校验，未新增第二套状态机，未新增写入路径。`misconception-fold.ts` 仍是唯一折叠实现；`types.ts` 只把 `rule_version` 的字面量从 1 改为 2。

## 3. 状态转换矩阵

四种策略下，一条合法历史的最终状态（两步独立正确）：

| 策略 | 可记录证据 | 允许的状态变化 | 禁止的状态变化 | 关闭建议 | 重新激活 | 写成 resolved |
| --- | --- | --- | --- | --- | --- | --- |
| `off` | 是（游标推进） | 无 | 全部 | 无 | 否 | 否 |
| `repairing` | 是 | `active`→`repairing`；目标负证据→`active` | `resolved`/`stale` 不重开 | 无 | 否 | 否 |
| `suggest` | 是 | 同上 | 同上 | 两步不同题目 → `proposed_resolved` | 否 | 否 |
| `reactivate` | 是 | 同上 + `resolved`/`stale` 遇目标负证据→`active` | 正证据不重开已关闭记录 | 同 `suggest` | 是 | 否 |

补充规则（四策略一致）：

| 输入 | 结果 |
| --- | --- |
| 有提示的正确 | `guided_positive`：不改变状态、不计入周期 |
| 已查看答案后的正确 | `exposure`：同上 |
| 缺少提示快照 | `insufficient`：同上（不默认“无帮助”） |
| 部分理解 / 证据不足 / 未评估 | 不改变状态 |
| 同一题目第二次正确 | 拒绝重复计入（`this item already counted`） |
| 无指纹的正确 | 可进入 `repairing`，不计为不同题目 |
| 无关知识错误 | 无诊断摘要 → 不触碰任何误区 |
| 指标冲突 / 已撤回 | `conflicting` / `invalid`：不改变状态 |
| 人工状态 | 以人工值为准；历史证据在水位以内不覆盖；提案被清除 |
| 完整性错误 | 冻结在该位置，其后事件一律拒绝 |

`off` 只记录游标；之后切到更高策略会整体重建并按新策略重折（已有覆盖）。

## 4. 增量与重建一致性结果

新增 `memory/learner/diagnosis-consistency.test.ts`（13 个用例），用专用子进程夹具 `__fixtures__/p3-diagnosis-worker.ts` 驱动真实存储。比较六条路径：

A. 一次性完整折叠（纯函数，见 `misconception-fold.test.ts` 的逐前缀穷举与固定种子序列）
B. 按顺序逐条增量投影
C. 批量增量投影（先落账本、后一次折叠）
D. 真实存储写入后重新加载
E. 全量重建
F. 真实第二进程重启后重新加载

比较字段：`status`、`cycle_items`、`cycle_started_by_seq`、`proposed_resolved`、`applied_seq`、`integrity_error_seq`、`manual.status`、`evidence_ids` 数量。

结果：

- 手工构造的混合历史（重复题目、无指纹、目标负证据、提示、暴露、部分理解、两条不同题目）在 B/C/D/E/F 上逐字段相等，并显式断言期望终态，避免“都错得一样”。
- 固定种子 `20260101`、长度 14 的伪随机历史，在 `repairing`/`suggest`/`reactivate` 三策略下 B/C/D/E/F 同样逐字段相等；失败序列可按种子复现。
- 纯折叠层对同一历史做了逐前缀“一次性折叠 vs 逐条续跑”比较，覆盖四种策略。

## 5. 历史数据兼容性

- **升级方式**：`PROJECTION_RULE_VERSION` 3→4 会触发一次全量重建；重建丢弃派生 `diagnosis_state`，从**未改动**的原始账本重折。原始事件不覆盖、不删除。
- **人工状态**：升级分支不再给已有游标的画像补人工戳，人工状态原样保留；这是本次同时修掉的一个迁移风险（否则升级会把派生状态错误冻结成人工状态）。
- **隔离验证**：`historical compatibility` 用例把派生状态改写为旧规则（`rule_version: 1`、错误的 `resolved` 与过期提案）而账本不变，重启后得到 `rule_version: 4`、`diagnosis_state.rule_version: 2`、由账本重折出的 `repairing` + 提案，且 `manual_status` 仍为 `null`——证明旧的错误派生值没有被当成人工结论冻结。
- 未在真实用户数据目录执行任何迁移；全部在隔离临时目录完成。

## 6. 剩余风险（未确认项）

- 读取处不校验 `diagnosis_state` 的语义；手写破坏值会被当作可解析输入，当前靠折叠重新推导，未在读取处直接判损坏。
- 生成/评分链路与 L1 投影仍分属不同 owner，不是跨存储事务；本次未改变该边界。
- 前端尚未消费 `proposed_resolved`（当前代码无引用），所以“建议关闭”仅存在于数据层，不构成 UI 承诺。
- `off` 策略下仍推进游标：后续切到更高策略需要一次重建才能生效，这是既有契约，本次保持不变。

## 7. 验证

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 定向（折叠层） | `npx vitest run apps/learning-agent/src/shared/misconception-fold.test.ts` | 52 通过 |
| 定向（存储/重启） | `npx vitest run apps/learning-agent/src/memory/learner/diagnosis-consistency.test.ts` | 13 通过 |
| 全量 | `npx vitest run` | **263 个文件全部通过；3289 通过、3 跳过、0 失败** |
| 构建 | `npm run build` | 通过（后端 tsc + 前端 vite） |
| 静态 | `git diff --check` | 无输出 |

未跳过、未删除、未降低任何相关断言。

## 8. 是否具备进入前端接入阶段的条件

**具备**，以以下前提为准：

- 状态语义现已确定且可重复计算：`status` 与 `diagnosis_state` 在六条路径上一致。
- `proposed_resolved` 可作为“建议关闭”的唯一数据依据；任何关闭仍须人工写入 `resolved`。
- `reactivate` 仍是独立的显式开关，默认 `off`；前端接入不得默认开启。
- 仍有第 6 节的残余风险，其中“读取处不校验 `diagnosis_state` 语义”建议在前端展示前补一条结构校验，但不阻塞数据层接入。

## 9. 交付

- 分支：`fix/e52-b3p3-diagnosis-consistency`
- 未合并 `main`，未进入下一阶段。
- 只提交任务相关文件；`.tmp_maas/`、`.tmp_repro/` 等无关本地文件保持未跟踪。
