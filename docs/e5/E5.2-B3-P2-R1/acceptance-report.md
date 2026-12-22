# E5.2-B3-P2-R1 已关闭误区复核正向链路修复与验收

## 结论

**PASS**（依据见第 5 节）。

## 1. 根因

复核凭据可以建立、模型可以生成题目，但最终提交固定返回 HTTP 409 `learning_conflict`，
学习记录不新增题目、revision 不推进。

调用链：

```
POST /review-target
  → resolveRepairTarget(purpose: "review")        # 服务端可信解析，冻结 purpose: "review"
  → setPendingRepairTarget                        # 写入 pending_repair_target，无 teaching_offer
POST /questions/generate
  → parseQuestionRequest(intent: misconception_verification, repair_offer_id)
  → validateRequest（生成前 gate）
  → generateQuestion（模型）
  → revalidateRepairTarget（模型后二次校验）
  → commitQuestion（写入锁内最终校验）              # ← 缺陷点
```

三层校验在修复前并不一致：

| 层 | 位置 | 修复前规则 | review 结果 |
| --- | --- | --- | --- |
| 生成前 gate | `server/routes/sessions.ts` `validateRequest`（约 1211 行） | `purpose === "review"` 时跳过 teaching 校验 | 通过 |
| 模型后 recheck | 同文件 `revalidateRepairTarget`（约 1393–1400 行） | review 只要求 pending 匹配 | 通过 |
| 最终写入 | `learning/record-store.ts` `commitQuestion`（约 975–984 行） | **无条件**要求 `pending_repair_target.offer_id` 与 `teaching_offer.offer_id` 同时等于 `expectedRepairOfferId` | 409 `RECORD_CONFLICT` |

复核目标由 `review-target` 端点直接建立，不存在教学邀请（已关闭记录没有可教内容），
因此第三层永远失败。错误最终由 `question-service.ts` 的 `mapRecordError` 映射为
`409 learning_conflict`，与运行时观察一致。

## 2. 缺陷复现（修复前）

先补失败测试，再改生产代码。新增用例位于 `learning/record-store.test.ts`
（`commitQuestion` 组）：

```powershell
npx vitest run apps/learning-agent/src/learning/record-store.test.ts -t "review question"
```

修复前结果：

```
× commits a review question without a teaching invitation
  LearningRecordError: 验证目标已切换，本次题目未提交
Tests  1 failed | 1 passed | 61 skipped
```

失败点即 `commitQuestion` 的写入锁内校验；记录未被修改。

## 3. 最小修复

把“目标是否仍是当前目标”收敛为**唯一**纯判断函数，三层共用：

`learning/repair-target.ts`

- `requiresTeachingInvitation(purpose)`：`review` 不需要教学邀请；
  `repair` 与缺省（P2 之前的旧目标）仍需要。这是 purpose 分支的唯一来源。
- `isCurrentRepairOffer({ pending, teaching, expectedOfferId })`：
  1. 请求未携带 handle → 不匹配；
  2. pending 必须是请求回声的那一个；
  3. 需要教学邀请的目标，teaching 必须覆盖同一个 handle；
     review 目标只需 pending 匹配。

`learning/record-store.ts`

- `commitQuestion` 写入锁内改用 `isCurrentRepairOffer`，仍未放宽任何校验：
  repair 目标必须 pending + teaching 双匹配，且替换/失效仍抛 `RECORD_CONFLICT`。

`server/routes/sessions.ts`

- 生成前 gate 与模型后 recheck 改用同一组函数，删除各自手写的
  `purpose === "review"` 分支，避免三层规则再次漂移。

没有删除 teaching 校验，没有用宽泛 OR 绕过，也没有把失败的复核静默降级为普通题
（`question-service.ts` 对“验证意图缺目标 / 普通意图带目标”仍分别 409）。

## 4. 规则结果

| 目标 | 资格 | 教学邀请 | 其它 |
| --- | --- | --- | --- |
| repair | active / repairing | 必须存在且 handle 一致 | 课程、概念、pending 均需匹配 |
| review | resolved / stale | 不要求 | 课程、概念、pending 均需匹配；仍经可信解析与 revalidate |
| 旧记录（无 purpose） | 按 repair | 必须存在 | 与修复前完全一致 |

## 5. 验证

### 5.1 定向回归（修复后）

```powershell
npx vitest run apps/learning-agent/src/learning/record-store.test.ts apps/learning-agent/src/learning/review-target.test.ts apps/learning-agent/src/server.e52-b3p2-review.test.ts apps/learning-agent/src/server.e52-b1-verification.test.ts apps/learning-agent/src/server.g11-commit-boundary.test.ts
```

结果：5 个文件、87 个用例全部通过（包含原有 B1 教学→验证、B3-P2 review 入口、
G11 归档边界，均未退化）。

### 5.2 新增端到端验收（本地模拟 Provider + 隔离临时目录）

新增 `server.e52-b3p2-r1-review-verification.test.ts`，走真实 HTTP 路由、真实记录存储、
真实 L1 投影，只在模型侧使用确定性本地 Provider。

| 用例 | 覆盖 | 结果 |
| --- | --- | --- |
| G01 | resolved 复核：200、created=true、purpose=review、awaiting_answer、revision 恰好 +1 | 通过 |
| G02 | stale 复核同链路 | 通过 |
| G03/G04 | active / repairing 拒绝复核（`not_reviewable`） | 通过 |
| G05 | 正常教学后的 repair 验证题仍成功 | 通过 |
| G06 | 无合法教学邀请的 repair 被拒绝 | 通过 |
| G07 | 跨课程复核被拒绝（`course_mismatch`） | 通过 |
| G08 | 伪造 handle、错误知识点、生成前失效目标均被拒绝且不写记录 | 通过 |
| G09 | 模型生成期间切换目标 → 409，旧目标不写入 | 通过 |
| G10 | 模型生成期间归档 → 409 `session_archived`，历史与 pending 目标不变 | 通过 |
| G11 | 相同 request_id 重放：created=false，不重复写入、不重复推进 revision | 通过 |
| G12 | 普通题不继承复核目标 | 通过 |
| G13 | 重启后合法持久化目标仍可提交 | 通过 |
| G14 | 复核题完成作答、评分、finalize；证据携带目标身份与专项诊断摘要 | 通过 |
| G15 | 默认 `diagnosisState=off` 下完成复核不改变误区状态 | 通过 |
| G16 | 隔离配置开启 `reactivate`：目标负证据重新激活，正证据不重开，无关普通错误不改变任何状态 | 通过 |

说明：G16 首次运行时最后一条断言失败，原因是测试自身写错——它假定种子里未经人工标记的
`repairing` 状态会在 `reactivate` 触发的全量重建后保留；实际全量重建会把未人工标记的派生状态
重建为 `active`。修正后的断言更强：比较该普通题前后**全部误区状态映射完全相等**，并额外断言
普通题不产生诊断。生产代码未为此放宽任何规则。

### 5.3 全量测试

```powershell
npx vitest run
```

结果：**263 个测试文件全部通过；3275 个用例通过、3 个跳过、0 个失败**（耗时约 346s）。
新增的 `server.e52-b3p2-r1-review-verification.test.ts` 也在本次全量运行中执行并通过。
没有用例因本次修改被删除、跳过或降低断言。

### 5.4 构建与静态检查

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 构建 | `npm run build` | 通过（后端 tsc + 前端 vite） |
| 空白/冲突检查 | `git diff --check` | 无输出 |
| 跳过测试 | — | 未跳过任何相关测试；`server.smoke.test.ts` 为仓库既有排除项，与本次无关 |

## 6. 兼容性与数据格式

- **无 schema 变更**：`purpose` 仍是可选字段，旧记录与旧冻结目标按 repair 语义处理。
- **无新增持久化路径**：仍由 `commitQuestion` 单点写入，writer lock、revision、
  幂等与归档保护全部保留。
- 复核题与 repair 题一样冻结 `repair_target`（含 `purpose: "review"`）并携带专项诊断计划，
  证据链路完全复用 B2 / B3-P1，未新增字段。
- 未修改前端页面，未扩展其它学习功能。

## 7. 剩余限制

- 生成前 gate、模型后 recheck 与写入锁内校验仍是三次读取，不是跨存储事务
  （L1 profile 与 session record 分属不同 owner）。窗口已被 recheck 与锁内校验收窄，
  与 B1 既有契约一致。
- `validateRepairTarget` 不校验 `purpose` 的具体取值；未知值按 fail-closed 视为 repair
  （要求教学邀请），不会放宽校验，但也不会在读取时直接判定记录损坏。
- G16 覆盖 `reactivate` 的正/负/无关错误三条主路径；更细的策略阶梯仍由既有
  `diagnosis-transition` / `misconception-fold` 测试覆盖。
