# G11 修复后专项验证（T05）

原始证据：

- 复现脚本修复前后：`assets/reproduction/g11-before.json`、`assets/reproduction/g11-after.json`
- 独立审查 C 组修复后：`assets/concurrency/review-http-after.json`
- 定向测试：`assets/tests/targeted.txt`
- 新增归档队列单测：`apps/learning-agent/src/server/session-archive-store.test.ts`
- 新增真实 HTTP 用例：`apps/learning-agent/src/server.g11-archive-commit.test.ts`

## 1. 会话归档专项 S01–S10

| 编号 | 场景 | 预期 | 实测 | 判定 |
|---|---|---|---|---|
| S01 | 正式验证题生成期间归档 | 409，题目 0 | R01：409 `session_archived`，questions 0，revision 1 | PASS |
| S02 | 普通题目生成期间归档 | 409，题目 0 | R02：409 `session_archived`，questions 0 | PASS |
| S03 | 已归档会话发起新出题 | 409 | R03 fresh：409 `session_archived` | PASS |
| S04 | 对未归档会话出题 | 200 | R03b / C03-legal：200，created true | PASS |
| S05 | 先提交题目后归档 | 保留合法历史 | R03b：题目 1，`GET /learning` 200 可读 | PASS |
| S06 | 归档成功后旧请求提交 | 不产生题目 | R01/R02：题目 0，revision/step 不变 | PASS |
| S07 | 生成后复查与持久化之间归档 | 明确可接受顺序 | 归档队列包住提交，二者互斥；见 `fix-design.md` §3 | PASS |
| S08 | 归档会话历史题目读取 | 正常读取 | R03 read_state 200，questions 1；`server.session-archive.test.ts` 重启后仍可读 | PASS |
| S09 | 恢复归档后的合法写入 | 恢复后可写 | `server.g11-archive-commit.test.ts` C03-restore：unarchive 后 200，题目 1 | PASS |
| S10 | 会话被删除 | 不能写成幽灵 | `server.session-archive.test.ts`：删除后 archive 404，无归档条目；`commitQuestion` 删除时 `RECORD_NOT_FOUND` | PASS |

## 2. B1 核心回归 C01–C05 / C09 / C10

独立审查脚本 `review-http.mjs` 修复后重跑（`assets/concurrency/review-http-after.json`）：

| 编号 | 场景 | 实测 | 判定 |
|---|---|---|---|
| C01 | 生成期间切换 M1/M2 offer | 旧请求 409 `repair_target_changed`，questions 0；M2 出题 200 冻结 M2 | PASS |
| C02 | 生成期间归档课程 | 409 `course_mismatch`，questions 0 | PASS |
| C03 | 生成期间归档会话 | **409 `session_archived`，questions 0**；对照新请求 409、0 题 | **PASS（原 FAIL）** |
| C04 | 生成期间删除 M1 | 409 `not_found`，questions 0 | PASS |
| C05 | 生成期间移除创建证明 | 409 `provenance_unknown`，questions 0 | PASS |
| C09 | 同 request_id 并发生成 | 状态 `[200,200]`、`created [true,false]`、同题、题目 1 | PASS |
| C10 | 生成期间修改无关画像字段 | 200，questions 1（未无依据拒绝） | PASS |

## 3. 幂等与历史语义

| 场景 | 实测 | 判定 |
|---|---|---|
| 已提交题目在归档后重放 | 归档会话重放返回 409（前置 gate 先拒绝），**不新增题目**；记录文件不变 | PASS |
| `commitQuestion` 重放（会话已归档、绕过前置 gate） | 返回 `created: false` 与同一 `question_id`，不写字节（`record-store.test.ts`） | PASS |
| 提交→归档 | 题目保留为合法历史，读取 200 | PASS |
| 新 request_id 在归档会话提交 | `RECORD_SESSION_ARCHIVED` → 409 `session_archived`，不写（`record-store.test.ts`） | PASS |

说明：前置 gate 与提交内复查是**纵深防御**的两层。正常 HTTP 路径在请求开始即被 409 拦截；提交内复查覆盖「请求已开始、生成期间才归档」的窗口。

## 4. 并发与锁安全 L01–L06

| 编号 | 场景 | 实测 | 判定 |
|---|---|---|---|
| L01 | Provider 超时/挂起时归档仍可完成 | 归档路由只取归档队列，不等待记录队列；模型调用在锁外 | PASS |
| L02 | 归档与题目提交同时到达 | 归档队列串行二者：先归档→提交 409；先提交→归档保留（`server-archive-store.test.ts` 顺序断言 + C03） | PASS |
| L03 | 并发生成与归档 | 同 request_id 并发生成仅一题（C09）；归档竞争下旧请求 409（C03） | PASS |
| L04 | 提交异常时锁释放 | `withArchiveMetadataLock` 在 `fn` 抛出后队列前进（`server-archive-store.test.ts`） | PASS |
| L05 | 归档异常不影响合法生成 | 生成路径的写入资格判定是只读；归档写失败只会让提交看到「未归档」，不会让提交自身失败。未单独构造归档写失败注入，按源码路径判定 | PASS（源码判定，未做故障注入） |
| L06 | 不同会话并发提交 | 归档队列为全局串行，提交在持久化窗口内短暂排队；无死锁（锁序单向） | PASS（记录代价） |

## 5. 定向测试与全量

- 定向：`record-store.test.ts`、`question-service.test.ts`、`server.g11-archive-commit.test.ts`、`server.session-archive.test.ts`、`answer-service.test.ts`、`session-archive-store.test.ts` —— 全部通过（`assets/tests/targeted.txt` 与本文件生成后追加的归档队列用例）。
- 全量：`npx vitest run` —— 见 `acceptance.md` §5，含 2 个既有/环境性失败的分析。
