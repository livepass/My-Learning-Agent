# E5.2-B1-G11 验收报告

修复分支：`fix/e52-b1-g11-session-archive-commit`
Git 基准：`origin/main = b9f81d82d78829131871ca368b25a4ce304cfa27`，tree `53f723eda9afbdc5cda056cbb920ada1753a15b6`，候选 `c6cf744`（`assets/git/baseline.txt`）。

## 1. 判定摘要

```text
G11 会话归档异步提交资格：PASS
其余 B1 门禁（C01/C02/C04/C05/C09/C10）：PASS（未回归）
合法历史 / 幂等 / 锁安全：PASS
B2/B3：未实现（维持原状）
```

## 2. 门禁结果

| Gate | 结果 | 证据 |
|---|---|---|
| G11 会话归档异步提交资格 | **PASS**（原 FAIL） | `assets/reproduction/g11-after.json` R01/R02 409、0 题；`assets/concurrency/review-http-after.json` C03 |
| G11 对照：同状态新请求 409 | PASS | R03 fresh、C03.control |
| 合法顺序：提交→归档保留历史 | PASS | R03/R03b、C03-legal |
| 恢复后可写 | PASS | C03-restore |
| 存在资格语义不变 | PASS | `sessionExists` 未改；删除仍 `RECORD_NOT_FOUND` |
| 错误码语义 | PASS | 归档 → 409 `session_archived`（非 `session_not_found`） |
| 持久化零副作用 | PASS | `side-effects-and-b3.md` §1 |
| 锁序无环、异常释放 | PASS | `fix-design.md` §3、`server-archive-store.test.ts` |
| B3 引用为既有合法来源 | PASS | `side-effects-and-b3.md` §2 |
| B2/B3 未提前实现 | PASS | 无新增评分/修复证据/自动 resolved |

## 3. 改动面

生产代码 4 文件 + 测试 3 文件：

- `learning/record-store.ts`（`RECORD_SESSION_ARCHIVED`、`sessionWritable`）
- `learning/question-service.ts`（deps、错误映射、提交包裹）
- `server/session-archive-store.ts`（`isSessionManuallyArchivedAsync`）
- `server/routes/sessions.ts`（错误映射、路由注入）
- `learning/record-store.test.ts`、`learning/question-service.test.ts`（单测）
- `server/session-archive-store.test.ts`（归档队列单测，新增）
- `server.g11-archive-commit.test.ts`（真实 HTTP C03 及合法顺序，新增）

## 4. 定向测试

`assets/tests/targeted.txt`：6 个文件 / 146 用例全部通过（含新增用例）。

## 5. 全量回归

`assets/tests/full-suite-after.txt`（`npx vitest run`）：

```text
Test Files  2 failed | 243 passed (245)
     Tests  2 failed | 3029 passed | 1 skipped (3032)
```

两个失败均**与本改动无关**，已逐一确认：

1. `server.e48-workbench.test.ts` → `allows an in_progress course to continue chatting`（`providerCalls` 期望 +1，实得 +2）。**在未应用本改动的 pristine 代码上单独运行同样失败**（临时 stash 后复跑确认），属既有问题。
2. `web/src/react/MarkdownArtifact.test.tsx` → `keeps an HTML artifact when it is followed by an SVG artifact`。**单独运行 25/25 通过**，属并行负载下的既有抖动。

## 6. TypeScript 与构建

- 后端 `tsc --noEmit`：exit 0（`assets/typecheck/backend.txt`）
- 前端 `tsc --noEmit`：exit 0（`assets/typecheck/frontend.txt`）
- `npm run build`：exit 0，`✓ built`（`assets/build/build.txt`）

## 7. 已知限制

| 编号 | 限制 | 影响 G11 | 说明 |
|---|---|---|---|
| L01 | 跨进程 `archives.json` 无分布式互斥 | 否 | 队列为进程内；不声称跨进程原子性 |
| L06 | 归档队列全局串行 | 否 | 不同会话提交在持久化窗口短暂排队，非模型调用 |
| L11 | `answer-service` 作答/评估路径未加归档复查 | 否 | 本缺陷仅针对异步题目提交；该窗口另行登记，未扩大修改面 |
| L12 | 未做归档写故障注入 | 否 | L05 按源码路径判定 |

## 8. 历史文档

保留且未改写：`docs/e5/E5.2-B1/`、`E5.2-B1-Final/`、`E5.2-B1-Final-Review/`。`E5.2-B1-Seal/` 仅在分支 `feat/e52-b1-trusted-misconception-target`（`a256c3a`），本分支未触碰；原 `NOT_PASS` 未改写为 `PASS`。
