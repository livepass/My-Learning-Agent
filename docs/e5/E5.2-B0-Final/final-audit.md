# E5.2-B0-Final 审查补正

日期：2026-12-01
分支：`fix/e52-b0-misconception-identity`（沿用）
基准：main `030c0621e509cc26c7cd3ad26fb4bdae7b31e9df`；父提交 `58e52d6b0ae3a8c320b8fb75a4d9cbdaeb18abf4`
性质：身份安全门禁与历史目标可信性修复

---

## 1. F01–F05 根因与处理

| 编号 | 根因 | 处理 | 证据 |
|---|---|---|---|
| F01 | `record_learning_evidence` 不读执行上下文；`assertMisconceptionEvidenceTarget` 只在证据自带 `course_id` 时查课程，而 Agent 证据从不带 | 工具从 `ctx.sessionManager` 取真实会话 → `resolveSessionCourse` 读持久化绑定 → 服务端写入 `course_id`/`session_id` → 提交前重新解析一次 | `session-course-validation.md`、`repro-before/after` |
| F02 | 只校验 ID 与概念，不追溯 `evidence_ids` 指向的真实事件 | 新增 `assessMisconceptionProvenance`：按账本逐条核对候选事件/结构化证据的概念与描述，分类 trusted / conflict / unknown / unclassified | `provenance-validation.md` |
| F03 | `assertMisconceptionUpdateAllowed` 对“新增记录”直接放行，任意 legacy ID 可入库 | 新增记录必须使用 `misc_v2_` 且等于自身内容算出的 ID；legacy 仅允许更新已有记录 | `identity-consistency.md` |
| F04 | 按描述解析只比对概念+描述，按 ID 解析只比对 ID；两者都不校验版本化 ID 与内容是否一致 | 抽出 `hasConsistentMisconceptionIdentity`，两条路径统一返回 `identity_conflict` | `identity-consistency.md` |
| F05 | 并发只测了同键去重 | 新增“他概念同描述 + 关联证据”“双关联”“关联 + 身份改写”三组并发实验 | `concurrency-validation.md` |

## 2. 修复前复现（真实执行）

在 B0 提交 `58e52d6` 的独立 worktree 中执行 `repro.ts`（脚本内容见 `assets/before-fix/repro.ts`）：

```text
B0BEFORE {"id":"F01","unboundSessionLinked":"recorded","eventsBefore":0,"eventsAfter":1}
B0BEFORE {"id":"F02","pollutedTargetLink":"allowed","foreignEvent":"evt_787a1b7"}
B0BEFORE {"id":"F03","newLegacyId":"allowed"}
B0BEFORE {"id":"F04","resolution":"resolved"}
```

同一脚本在当前代码上执行：

```text
B0BEFORE {"id":"F01","unboundSessionLinked":"rejected:MISCONCEPTION_SESSION_UNAVAILABLE","eventsBefore":0,"eventsAfter":0}
B0BEFORE {"id":"F02","pollutedTargetLink":"rejected:MISCONCEPTION_PROVENANCE_UNTRUSTED","foreignEvent":"evt_0c494d9a"}
B0BEFORE {"id":"F03","newLegacyId":"rejected:MISCONCEPTION_IDENTITY_CONFLICT"}
B0BEFORE {"id":"F04","resolution":"identity_conflict"}
```

日志：`assets/before-fix/repro-before.txt`、`assets/after-fix/repro-after.txt`。

说明：F01 的复现使用“无绑定会话 + 课程 B 误区”，旧代码直接写入（事件数 0→1）。这不是人为制造：旧工具确实没有会话参数，`course_id` 只能来自模型或为空。

## 3. 生产代码变更

| 文件 | 变更 |
|---|---|
| `memory/learner/misconception-identity.ts` | 严格身份完整性；`identity_conflict` 状态；历史来源追溯；新增记录身份规则；会话/来源错误码 |
| `memory/learner/learner-tools.ts` | 工具依赖注入 `resolveSessionCourse`；执行上下文取会话；提交前二次解析；证据写入服务端课程/会话 |
| `memory/learner/profile-store.ts` | `validate(profile, events)` 可异步，账本由存储在锁内读取（避免 `loadEvents` 重入死锁） |
| `agent/learning-extension.ts` | 真实绑定解析器：会话文件存在 + 绑定的课程为 `in_progress`；异常/缺失一律 unavailable |
| `server/routes/learner.ts` | 新错误码映射为 409 |
| `agent/teaching-entry-agent.test.ts` | 夹具改为文件会话 + 课程绑定，断言证据课程/会话来自服务端 |

未修改：误区状态引擎、掌握度/权重、推荐、B2 状态机、课程生命周期、`Misconception` 结构。

## 4. 关键设计决定

1. **模型声明的 `session_id` 不再是权威**：关联证据时用运行时 `ctx` 的会话覆盖；参数里的 `session_id` 只对无关联的普通证据保留原行为。
2. **课程只来自持久化绑定**：`resolveCourseContext` 已有能力，直接复用；未绑定 → `unclassified`（拒绝关联）；绑定损坏/课程非进行中 → `unavailable`（拒绝）。
3. **跨存储不做“天然原子”的声明**：校验在学员库锁内，但课程绑定是另一个存储。提交前再次解析绑定，缩小窗口；`profile-store` 注释明确“不是跨存储事务”。
4. **来源未知不等于污染，也不等于可信**：`provenance_unknown` 在 Agent 路径允许关联但记录日志 `trust`；正式 B2 路径应使用 `require_trusted`。`provenance_conflict`/`identity_conflict` 一律拒绝。
5. **新增记录必须自证身份**：legacy ID 仅用于历史记录更新，避免新数据再次制造歧义。

## 5. 冻结边界

| 冻结项 | 状态 |
|---|---|
| 掌握度、稳定性、证据权重 | 未改 |
| `active → repairing` 门槛、自动 resolved | 未改 |
| 推荐优先级、复习资格 | 未改 |
| B2 题目/评分契约 | 未改 |
| 课程生命周期、AppShell | 未改 |
| 真实用户数据、模型配置 | 未读取/未改 |
