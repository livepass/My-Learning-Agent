# E5.2-B0-Closure：验收门禁

每条门禁给出结论、实际测试代码位置与原始日志路径。
日志目录：`assets/`（`baseline/`、`before-fix/`、`after-fix/`、`targeted-tests/`、`http-tests/`、`concurrency/`、`full-suite/`、`typecheck/`、`build/`）。

| 门禁 | 结论 | 依据 |
| --- | --- | --- |
| G01 Git 基准及冻结边界 | PASS | 见 §1 |
| G02 修复前问题复现或排除 | PASS | 见 §2，`assets/baseline/`、`assets/before-fix/` |
| G03 统一可信目标解析入口 | PASS | 见 §3 |
| G04 真实 Agent 生产路径接入 | PASS | 见 §4 |
| G05 同知识点同描述歧义阻断 | PASS | 见 §5 |
| G06 新增及更新不制造新歧义 | PASS | 见 §6 |
| G07 批量更新无部分写入 | PASS | 见 §7 |
| G08 普通证据不冒充具体误区来源 | PASS | 见 §8 |
| G09 correction 有效证据视图读取 | PASS | 见 §9 |
| G10 未知来源不循环自证可信 | PASS | 见 §10 |
| G11 非法关联账本零新增 | PASS | 见 §11 |
| G12 合法身份失效竞争实验 | PASS | 见 §12 |
| G13 幂等及重建保护 | PASS | 见 §13 |
| G14 真实 HTTP 接口验收 | PASS | 见 §14 |
| G15 B1/B3 权威入口可复用 | PASS | 见 §15 |
| G16 全量回归零失败 | PASS | 见 §16 |
| G17 前后端 TypeScript 检查 | PASS | 见 §17 |
| G18 完整生产构建 | PASS | 见 §18 |
| G19 已知限制及原始证据完整 | PASS | 见 §19 |

---

## 1. G01 基准与冻结边界

`assets/baseline/git-baseline.txt`：

```
branch: fix/e52-b0-misconception-identity
head: acfdf84d6b575807bd0bff600d49071dffdf06f5      head_tree: bc12e65f3536d2c1f9ec502066ad3c56c76dcfd5
remote_main: 030c0621e509cc26c7cd3ad26fb4bdae7b31e9df   remote_main_tree: c97bdf272554d8dc4026765ae96cf118097de548
remote_branch: acfdf84…（与父提交一致）
local_main: 19e16e41…（落后远程 4 个提交，无分叉、无本地独有提交）
```

冻结范围核对：`git diff --stat` 只包含 `memory/learner/*`、`server/routes/learner.ts`、两个测试文件与本文档目录；
无掌握度/稳定性/阈值/权重/状态机/推荐/调度/AppShell/Provider 改动（见 `final-audit.md` §3、§4）。

## 2. G02 修复前复现或排除

`assets/baseline/repro-before-fix.txt`（父提交，真实函数 + 隔离目录）与
`assets/after-fix/repro-after-fix.txt`（修复后）。逐项对照见 `final-audit.md` §2。
R01/R02/R03/R06 复现；R04 复现为「未接入有效证据视图」；R05 身份字段复现、描述规范化部分标记
`NOT_REPRODUCED_WITH_EVIDENCE`（未为不存在的问题改代码）。

## 3. G03 统一解析入口

`misconception-identity.ts` › `resolveTrustedMisconceptionTarget` / `assertTrustedMisconceptionTarget`：
status 覆盖 `trusted` / `provenance_unknown` / `not_found` / `ambiguous` / `identity_conflict` /
`ownership_mismatch` / `course_mismatch` / `course_unverified` / `provenance_conflict` /
`context_missing` / `unclassified`，10 项检查与判定顺序见 `trusted-target-contract.md` §3。
契约：`trusted-target-contract.md`。

测试：`misconception-trusted-target.test.ts` › T01–T15（29 例全部通过，见 `assets/targeted-tests/`）。

## 4. G04 真实 Agent 生产路径接入

`learner-tools.ts` 的 `record_learning_evidence` 在 `recordEventAndUpdateProfile(..., { validate })`
提交前校验中调用 `assertTrustedMisconceptionTarget`（课程来自服务端会话解析，`allow_unknown`）；
`assertMisconceptionEvidenceTarget` 保留为委托封装。

测试（均经真实工具执行路径）：`misconception-trusted-target.test.ts` ›
T05 + C05、T06、T12 + P02、P11、C03、C04、C07 + C08；
既有 `misconception-identity.tool.test.ts` › BF01–BF10（10 例通过）。

## 5. G05 同知识点同描述歧义阻断

读侧：权威解析在按 ID 成功后追加同描述唯一性检查（`competitors` 返回竞争者）。
写侧：`assertMisconceptionEvidenceTarget` 委托同一入口，拒绝发生在账本追加之前。

测试：`T05 + C05`（两条历史 ID 均 `MISCONCEPTION_AMBIGUOUS`、账本 +0、`evidence_ids` 仍为空）、
`T06`（历史 ID 与 v2 孪生同样拒绝）；复现对照 R01。

## 6. G06 新增及更新不制造新歧义

`assertMisconceptionUpdateAllowed` + `mergeMisconceptionRecords`：单条字段/身份校验、
合并结果校验、整批「分组不得变大」校验。

测试：`misconception-write-guard.test.ts` › U01–U12（11 例全部通过）；
其中 U04（新增同描述 v2 被拒）、U05（改描述制造碰撞被拒）、U08（整批新歧义被拒）、
U10（校验值 = 持久化值）、U11（既有歧义不阻塞无关编辑）、U12（候选重复出现复用原 ID）。

## 7. G07 批量无部分写入

`updateProfile` 在 `mutateProfile` 的 mutator 内先校验后赋值，抛错时不调用 `saveProfileLocked`。

测试：`U08`（被拒后 `profile.version` 与 ID 集合均不变）、`U09`（同批合法更新的
`severity` 与 `manual` 均未写入）。

## 8. G08 普通证据不冒充来源

`assessMisconceptionProvenance` 对无 `misconception_id` 的同知识点证据分类为 `unverified`（非 proof）。

测试：`misconception-trusted-target.test.ts` › P03（`trust=provenance_unknown`、`proof_refs=[]`）；
复现对照 R03（修复前为 `trusted`）。

## 9. G09 correction 有效证据视图

`assessMisconceptionProvenance` 用 `buildEffectiveEvidence()` 建立证据索引，引用暴露
`effective_result` / `corrected`；历史归属不因 correction 改变。

测试：`P09 + P10 + C09`（原始事件 `correct` → 有效 `unknown`；
`effective.concept_id` / `misconception_id` 不变；引用 id 集合前后一致；状态仍回退为 `active`）；
复现对照 R04。

## 10. G10 未知来源不循环自证

`asserted`（无服务端 attempt 溯源的自声明关联）不计为 proof；只有记录的首条来源观察或
服务端 attempt 证据才是 proof。

测试：`P11`（真实工具 `allow_unknown` 写入关联后仍 `provenance_unknown`，
`require_trusted` 抛 `MISCONCEPTION_PROVENANCE_UNTRUSTED`）；复现对照 R06。

## 11. G11 非法关联账本零新增

`recordEventAndUpdateProfile` 的 `validate` 在 `appendEvent` 之前执行。

测试：`T05 + C05`（+0）、`T06`（+0）、`T12 + P02`（工具路径 `MISCONCEPTION_PROVENANCE_CONFLICT`，+0）、
`C03`（+0）、`C07 + C08`（非法 +0，随后合法 +1）；复现对照 R01。

## 12. G12 合法身份失效竞争实验

实验 A（失效先提交 → 关联拒绝）：`C03`，顺序断言 `["precheck","invalidated","commit-check"]`，
结果 `MISCONCEPTION_NOT_FOUND`，账本 +0。
实验 B（关联先提交 → 事实保留）：`C04`，账本保持 1 条且保留 `misconception_id`。
明细：`concurrency-validation.md`，日志 `assets/concurrency/concurrency.txt`。

## 13. G13 幂等及重建保护

`C01 + C02`（同键并发 → `duplicate`/`recorded`，异内容 → `LEARNING_RECORD_CONFLICT`）、
`C07 + C08`（重放幂等、失败后可恢复）、`P14 + C10`（重建后结论与引用集合一致）。
既有覆盖仍通过：`misconception-identity.store.test.ts` › W10/W11、F05（三条并发）。

## 14. G14 真实 HTTP 接口验收

路由：`PATCH /api/learner/profile/misconceptions/:miscId`（`server/routes/learner.ts`），
这是唯一的误区 HTTP 写入口，只写人工字段。

| 要求 | 结论 |
| --- | --- |
| 合法更新成功 | `server.e52-b0-identity.test.ts` › B0-W01（200，`manual.status` 写入） |
| 非法新增身份拒绝 | 同上 › B0-Closure/G14：请求携带 `misconception_id`/`description` 被忽略，身份字段不变、记录数不变 |
| 制造同描述歧义拒绝 | HTTP 面没有描述写入能力（G14 已证明）；等价场景由权威路径 `U05` 覆盖 |
| 非法批量无部分写入 | HTTP 面没有批量误区接口（路由清单见 `git grep "url ===" server/routes`）；由 `U09` 覆盖 |
| 错误码/状态 | B0-W02（409 `misconception_concept_mismatch`）、B0-W08（409 `misconception_ambiguous` + `concept_ids`） |
| 原有编辑能力无回归 | B0-W01、B0-W08 scoped 更新，以及既有 goals/knowledge 路由测试 |

日志：`assets/http-tests/http-misconception.txt`（7 例通过）。

## 15. G15 B1/B3 可复用

`misconception-trusted-target.test.ts` › G15 直接以 B1 所需上下文
（`misconception_id` + `concept_id` + `course_id` + `require_trusted` + 账本）调用统一入口：
合法目标 `trusted` 且返回目标与 `proof_refs`；换课程即 `course_mismatch`，调用方无需重写任何检查。

## 16. G16 全量回归

```
命令：npx vitest run
测试文件：239  通过 239
测试用例：2968  通过 2965  失败 0  跳过 3
退出码：0
```

日志：`assets/full-suite/full-suite.txt`。新增 41 例（29 + 11 + 1）全部包含在内。

### 关于既有测试套件的稳定性（如实记录）

同一命令在本机先后运行四次，前三次各出现 **1 个与本次改动无关** 的既有 E2E/UI 抖动，
第四次零失败：

| 运行 | 命中文件 | 现象 | 单文件复跑 |
| --- | --- | --- | --- |
| run1 | `web/.../MarkdownArtifact.test.tsx` | `beforeAll` 预加载 mermaid 超过 60s | 25/25 通过（19s） |
| run2 | `web/.../PracticePage.test.tsx` | finalize 失败场景的异步状态断言 | 89/89 通过 |
| run3 | `server.course-archive.test.ts` | 7 例连续 503（首个用例写入即被拒） | 15/15 通过（14.5s） |
| run4 | — | 零失败 | — |

三份失败日志保留在 `assets/full-suite/full-suite-run1-flake.txt`、`full-suite-run2-flake.txt` 与
`full-suite-serialized.txt`（run3 以 `--maxWorkers=6` 运行）。
`server.course-archive.test.ts` 的 503 来自 `assertOwner` 把一次瞬时文件读错误记为 `state.fatal`
（`profile-store.ts` 的既有行为），属 Windows 高并发下的既有存储健壮性问题，
不在本轮误区身份范围内，已登记为已知限制，未修改。

## 17. G17 前后端 TypeScript

```
npx tsc -p apps/learning-agent/tsconfig.json --noEmit      → exit 0
npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit  → exit 0
```

日志：`assets/typecheck/backend.txt`、`assets/typecheck/frontend.txt`。

## 18. G18 完整生产构建

```
npm run build → exit 0（后端 tsc + 前端 tsc && vite build，✓ built）
```

日志：`assets/build/build.txt`。

## 19. G19 已知限制与证据完整性

已知限制见 `final-audit.md` §5（跨存储窗口、课程归属不可追溯、历史脏身份不自动修复、
正式关联证据暂无生产来源、未执行的验证项、E5.2-D）。
原始日志按 `assets/` 九个目录归档；每条门禁在本文与对应专题文档中均有测试名或日志路径。
