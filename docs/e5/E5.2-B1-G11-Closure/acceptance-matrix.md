# G01–G25 验收矩阵（G11 收尾）

候选：`8319c578edc98ff6bab763d4824b83322be8de50` / tree `a943fbd055c98619675fb1dbe88a97c78a79bf1c`；基点 `b9f81d8`（`origin/main`）。

门禁编号采用 **G11 修复任务书 T06** 的编号（不是 B1-Final-Review 的同名编号）。状态只用 PASS / FAIL / NOT_VERIFIED / BLOCKED。「证据来源」区分三种情况：

- **本次收尾执行**：本轮实际运行，原始输出在本目录 `assets/` 下；
- **前序执行（已提交证据）**：G11 研发或 B1 独立审查时实际执行，原始输出在各自目录（`docs/e5/E5.2-B1-G11/`、`docs/e5/E5.2-B1-Final-Review/`）；本矩阵不把其结论冒充为本次重跑；
- **源码判定（未执行）**：只阅读代码得出的结论，不作为已执行验证。

| Gate | 结果 | 生产代码位置 | 测试 / 实验 | 原始证据 | 实际断言 | 证据来源 | 剩余限制 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G01 Git 基准明确，历史证据保留 | PASS | — | `git fetch` / `rev-parse` / `diff --name-status` / `status` | `assets/git/refs.txt`、`branch-diff.txt`、`diff.txt`、`status.txt` | 分支基点 `b9f81d8`；候选 `8319c57`/tree `a943fbd0…`；生产改动 4 文件、测试 4 文件；`git diff 8319c57 -- docs/e5/E5.2-B1-G11` 为空（历史日志未改写） | 本次收尾执行 | 本地 `main` 落后于 `origin/main`，比较以基点为准 |
| G02 原始 C03 缺陷成功复现 | PASS | `sessions.ts` `revalidateRepairTarget`（修复前版本） | 真实 HTTP 复现 `g11-http.mjs`；B1 独立审查 `review-baseline.mjs` | `docs/e5/E5.2-B1-G11/assets/reproduction/g11-before.json` R01/R02；`docs/e5/E5.2-B1-Final-Review/assets/reproduction/baseline-results.json` R04 | 修复前：归档 200、旧请求 200、`questions: 1`（独立审查 R04 同为 `archive_status:200`、`response_status:200`、`questions:1`） | 前序执行（已提交证据）；本轮未重跑该脚本 | before-fix 脚本版本未绑定到具体 tree（沿用前序登记） |
| G03 会话存在与写入资格语义明确 | PASS | `record-store.ts` `sessionExists`（存在）与 `sessionWritable`（可写）分离；`sessions.ts:1276`–`1279` 注入 | `record-store.test.ts`；`server.g11-archive-commit.test.ts`；R03 | `assets/targeted-tests/targeted.txt`；`g11-after.json` R03 | `sessionExists` 未改（删除仍 `RECORD_NOT_FOUND`）；归档会话旧请求 409 `session_archived` 而非 `session_not_found`；历史仍可读 | 本次收尾执行（定向）+ 前序 R03 | — |
| G04 正式误区题生成期间归档后不能提交 | PASS | `question-service.ts:393`（提交包裹）；`record-store.ts:922` | C03；P02；浏览器 W05 | `assets/concurrency/p01-p04-commit-boundary.log` `[P02]`；`review-http-after.json` C03；`assets/browser/w05-archived-refusal.png` | C03：归档 200 → 旧请求 409 `session_archived`、0 题；P02：同结果且 `record_byte_identical:true`；W05：真实前后端 409 + 零写入 | 本次收尾执行（P02/W05）+ 前序 C03 | 跨进程归档协调未覆盖（L01） |
| G05 普通题目生成归档保护 | PASS | 同上（普通题与验证题共用 `commitQuestion`） | R02；P04 | `g11-after.json` R02；`[P04]` | R02：归档 200 → 旧请求 409、0 题；P04：普通题同边界 409、记录字节不变 | 本次收尾执行（P04）+ 前序 R02 | — |
| G06 生成后重新检查实时归档状态 | PASS | `commitQuestion` 内 `await input.sessionWritable()`（`record-store.ts:922`） | `question-service.test.ts`「refuses to commit when the session is archived during generation」；P02 | `assets/targeted-tests/targeted.txt`；`[P02]` | 模型生成期间置为不可写 → 409、`questions:0`、`revision:1`；检查发生在记录写锁内、追加之前 | 本次收尾执行 | 归档标志在记录文件外，靠归档队列串行（设计如此） |
| G07 最终提交与归档具有明确协调顺序 | PASS | 锁序 `withArchiveMetadataLock`（`session-archive-store.ts:52`）→ `runExclusive` → `sessionWritable` → 追加 | P01/P02；`question-service.test.ts`「takes the write-eligibility lock around the commit only」 | `p01-p04-commit-boundary.log`；`assets/targeted-tests/targeted.txt` | 单元测试事件序 `["model","lock:enter","writable","lock:exit"]`；P01 提交先完成（`flagAtCommit == [undefined, undefined]`）→ 归档排队；P02 归档先完成 → 提交 409 | 本次收尾执行 | 顺序为进程内互斥（L01） |
| G08 最终复查至持久化竞态得到验证 | PASS | 同上 | P01–P04（真实 `LearningRecordStore` + 真实归档路由 + barrier/deferred） | `assets/concurrency/p01-p04-commit-boundary.log`、`assets/targeted-tests/targeted.txt` | P01：提交先落盘、归档后不可再追加；P02/P04：归档先完成 → 409、0 题；P03：提交异常后队列继续 | 本次收尾执行 | 未做跨进程压测（L01）、未做故障注入（L02） |
| G09 Provider 暂停期间不长期占用归档锁 | PASS | `question-service.ts:393` 的 `withWriteEligibilityLock` 只包提交，不跨模型调用 | `question-service.test.ts` 锁范围用例；P01 | `assets/targeted-tests/targeted.txt`；`[P01-during-hold]` | 事件序证明模型调用在 `lock:enter` 之前；P01 占位任务持有期间归档未写、记录未变（证明归档确实被队列挡住，而不是被模型挡） | 本次收尾执行 | 以单元事件序 + P01 占位任务证明；未做长时间慢模型压测 |
| G10 不新增死锁及异常锁释放问题 | PASS | `withArchiveMetadataLock` 尾链 `run.then(() => undefined, () => undefined)`；`finally` 释放 | P03；`session-archive-store.test.ts`「keeps the queue moving after a throwing operation」；`question-service.test.ts`「releases the write-eligibility lock when the commit is refused」 | `[P03]`；`assets/targeted-tests/targeted.txt` | P03：提交异常 → 503，之后归档 200、恢复 200、合法出题 200；队列拒绝安全 | 本次收尾执行 | — |
| **G11 原 B1-G11 实时写入资格门禁通过** | **PASS** | `record-store.ts:922`、`question-service.ts:393`、`sessions.ts:1276`–`1279`、`session-archive-store.ts:52` | C03、P01–P04、W05、定向 184 | `p01-p04-commit-boundary.log`、`review-http-after.json`、`w05-archived-refusal.png`、`assets/full-suite/full-suite.txt` | 原缺陷（归档后旧请求 200/1 题）不再出现：修复后 R01/R02/C03/P02/P04 一律 409 `session_archived`、0 题；合法历史保留（P01/R03）；浏览器真实 409 | 本次收尾执行（P01–P04/W05）+ 前序 C03/R01/R02 | 跨进程归档协调未覆盖（L01） |
| G12 归档前合法历史题目保留 | PASS | `commitQuestion` 先追加、归档只写 `archives.json`；重放早于写资格判定 | P01；R03/R03b；C03-legal；浏览器 W04/W07 | `[P01]`；`g11-after.json` R03/R03b；`assets/browser/browser-summary.json` | P01：题目先落盘、`revision:2`、`step:awaiting_answer`，归档后仍 1 题且不可再追加；R03b 归档后读取 200；W04 历史可读、W07 刷新后仍在 | 本次收尾执行 | — |
| G13 正常及恢复归档后的出题兼容 | PASS | 归档/恢复路由写显式 `true/false`；恢复后可写 | P04；C03-restore；浏览器 W06 | `[P04]`；`assets/targeted-tests/targeted.txt`（`C03-restore`）；`browser-summary.json` | P04：恢复 200 → 普通出题 200、`created:true`、1 题，`archives.json[session]=false`；W06 真实前后端恢复后出题成功 | 本次收尾执行 | — |
| G14 幂等及历史请求契约兼容 | PASS | `question-service.ts` 重放；`record-store.ts` 幂等判定先于写资格 | C09；R03 replay；`record-store.test.ts` 归档重放用例 | `review-http-after.json` C09；`g11-after.json` R03；`assets/targeted-tests/targeted.txt` | C09：`[200,200]`、`created [true,false]`、同题、1 题；R03：归档后重放 409 且题目仍 1；记录级重放 `created:false` 且不写字节 | 本次收尾执行（定向）+ 前序 C09 | — |
| G15 既有 offer、课程及误区资格保护无回归 | PASS | `sessions.ts` gate/校对、`commitQuestion(expectedRepairOfferId)` | C01/C02/C05/C10；V0/V1/V2；P02 | `review-http-after.json`；`[P02]` | C01 409 `repair_target_changed`、0 题；C02 409 `course_mismatch`；C05 409 `provenance_unknown`；V1 `teaching_offer_target_mismatch`；P02 `pending_repair_target_preserved:true`、`teaching_offer_preserved:true` | 前序执行 + 本次 P02（`sessions.ts` 改动为错误映射与路由注入，不触及这些校验） | — |
| G16 被拒绝请求不产生错误持久化副作用 | PASS | 拒绝发生在追加之前 | R01/R02；P02；`side-effects-and-b3.md` §1 | `g11-after.json`；`[P02]` | 新增 questions/exposures/attempts/学习证据均为 0；checkpoint `revision:1` 不变；`frozen_target:null`；邀请与 pending 保持归档前状态；记录字节一致 | 前序执行（副作用审计）+ 本次 P02 字节级复核 | — |
| G17 非 stream 教学路径无回归 | PASS | `/api/chat`（非流式）路径；`chat.ts` 本分支零改动 | `server.e48-workbench.test.ts` 9 用例（含非流式 200、课程状态拒绝、未绑定拒绝） | `assets/targeted-tests/targeted.txt`；`assets/git/branch-diff.txt` | 非流式聊天 200 且消息 +2、仅 1 次聊天模型调用；课程状态拒绝在 `/api/chat` 与 `/api/chat/stream` 两端一致；`git diff b9f81d8..HEAD -- chat.ts` 为空 | 本次收尾执行（定向） | 浏览器 W01–W08 走前端流式路径，非流式由定向测试覆盖 |
| G18 B3 关联引用疑问获得证据支持 | PASS | `learning/evidence-adapter.ts`（无已验证来源时省略 `misconception_id`） | T0/T1/T2 事件普查 | `g11-after.json` T0/T1/T2；`side-effects-and-b3.md` §2 | `Δrefs_teaching = 0`、`Δrefs_answer = 0`；`repair_evidence_events: 0`；`evidence_with_misconception_id: 0`；误区仍 `active` | 前序执行（已提交证据） | 未删除既有合法创建引用；`b3_refs:1` 为历史创建来源 |
| G19 未提前实现 B2/B3 | PASS | — | 生产 diff 关键词搜索 | `assets/git/g21-scope.txt` | 新增 101 行生产代码中无 `diagnostic_score`/`repair_evidence`/`auto_resolved`/`mastery`/`b2_`/`b3_`（`grep` exit 1） | 本次收尾执行 | — |
| G20 定向回归零失败 | PASS | — | 9 个测试文件 | `assets/targeted-tests/targeted.txt` | 9/9 文件、184/184 用例、0 失败、0 跳过、25.63s、`TARGETED_EXIT=0` | 本次收尾执行 | — |
| G21 完整全量回归零失败 | PASS | — | `npx vitest run` | `assets/full-suite/full-suite.txt` | 247/247 文件；3038 passed \| 3 skipped；0 failed；289.36s；`FULL_SUITE_EXIT=0` | 本次收尾执行 | 3 个环境条件性跳过（见 `engineering-validation.md` §7） |
| G22 前后端 TypeScript 通过 | PASS | — | `tsc --noEmit`（前后端） | `assets/typecheck/backend-tsc.txt`、`frontend-tsc.txt` | 两端 stdout/stderr 均为 0 字节、退出码显式记录为 0 | 本次收尾执行 | — |
| G23 完整生产构建通过 | PASS | — | `npm run build` | `assets/build/build.txt` | `✓ 6022 modules transformed`、`✓ built in 33.52s`、`BUILD_EXIT=0` | 本次收尾执行 | — |
| G24 浏览器核心业务回归通过 | PASS | 前端 + 服务端 | W01–W08 | `assets/browser/browser-run.txt`、`browser-summary.json`、7 张截图 | 8/8 PASS、`pageErrors:[]`、5 次 fixture 调用；分类 `ENGINEERING_FUNCTIONAL_VALIDATION` | 本次收尾执行 | 确定性 fixture，非真实模型；无教学有效性结论（L07） |
| G25 原始日志及已知限制完整登记 | PASS | — | 本目录 | `known-limitations.md`、`assets/**` | 所有结论指向本目录原始文件；L01–L08 与未执行项清单明确标注 | 本次收尾执行 | — |

## 汇总

```text
PASS: 25
FAIL: 0
NOT_VERIFIED: 0
BLOCKED: 0
```

## 判定

```text
E52_B1_G11_CLOSURE_PASS
READY_FOR_E52_B1_G11_FINAL_REVIEW
```

## 矩阵自身的证据边界

- G02/G03（R03 部分）/G15/G16/G18 的证据来自前序已提交运行（`docs/e5/E5.2-B1-G11/` 与 `docs/e5/E5.2-B1-Final-Review/`）。本矩阵把它们标为「前序执行」，不冒充本次重跑。
- 本分支改动的 4 个生产文件涉及的 gate（G03–G14）由本次定向、P01–P04、W02/W05 与全量证据覆盖。
- G17 只由定向测试与「`chat.ts` 零改动」证明；浏览器验证走前端流式路径，不构成非流式路径的浏览器证据。
- 未执行项：跨进程并发（L01）、归档写故障注入（L02）、真实模型教学有效性（L07）、CI 文件符号链接环境复跑。它们不改变本矩阵的 PASS，但也不被写成已执行。
