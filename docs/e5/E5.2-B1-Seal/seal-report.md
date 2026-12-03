# E5.2-B1-Seal 合并后封存核查报告

## 最终状态

```text
E52_B1_SEAL_NOT_PASS
```

原因：**G11 仍未通过**。在 main 当前内容（即 PR #32 合并后的 `c6cf744` 内容）上复核，题目生成期间归档会话，旧请求仍以 200 写入 1 道题；同一归档状态下的新请求返回 409 `session_archived`。该缺陷在上一轮独立验收中已被判为 F03 核心失败，PR #32 合并后仍然存在，因此不满足封存条件。

本轮未修改生产代码，未重新开展 F01–F04 修复，未实现 B2。

## 1. Git 基准

| 项 | 值 |
|---|---|
| origin/main | `b9f81d82d78829131871ca368b25a4ce304cfa27` |
| origin/main tree | `53f723eda9afbdc5cda056cbb920ada1753a15b6` |
| 候选 Commit | `c6cf7443809339c064d339fde27de2d678df169d` |
| 候选 tree | `53f723eda9afbdc5cda056cbb920ada1753a15b6` |
| PR #32 merge Commit | `b9f81d82d78829131871ca368b25a4ce304cfa27` |
| merge tree | `53f723eda9afbdc5cda056cbb920ada1753a15b6` |
| `git diff --exit-code candidate merge` | exit 0 |
| 合并后后续提交 | 无 |

结论：

- PR #32 已合并；
- 合并版本与 B1-Final 候选内容完全一致（tree 相同、diff 为空）；
- 没有额外未验收的生产变更；
- main 历史在 `b9f81d8` 之后没有新提交，`b9f81d8` 就是当前 main。

原始输出：`assets/git/git-tree-verification.txt`。

## 2. 非 stream 教学路径（N01–N05）

真实 `/api/chat` + 真实会话文件 + 确定性 fixture；结果 `assets/non-stream/n-results.json`：

| 编号 | 场景 | 实际结果 | 结论 |
|---|---|---|---|
| N01 | 正常针对性教学且 Assistant 回复持久化 | 200；消息 3→6；offer target=M1、`teaching_completed_at` 存在 | PASS |
| N02 | Provider 调用失败 | 500；无邀请 | PASS |
| N03 | Assistant 回复未成功持久化（会话文件只读） | 500 `EPERM`；消息数不变；无邀请 | PASS |
| N04 | 普通教学（无目标） | 200；无邀请 | PASS |
| N05 | 教学过程中目标变化（M1→M2） | 两个不同邀请；旧邀请接受 409 `teaching_offer_mismatch` | PASS |

说明：非 stream 路径没有 stream 的 `confirmTurnPersistence` 显式 revision 确认，而是在 `runPromptInSession` 返回后直接 `completeTeachingTarget`。实测持久化失败会抛错并走 catch → `abandonTeachingTarget`，因此没有产生虚假邀请。该实现依赖 runtime 在写失败时抛错，已登记为 L15 非阻塞限制。

## 3. 教学与练习会话契约

- LearnPage 教学后保留同一 `sessionId`；点击验证邀请调用 `navigate("practice", { actionIntent })` 时**不传**新的 session，PracticePage 使用当前 `sessionsStore.currentSessionId`；
- 服务端 `POST /api/sessions/:id/learning/repair-target` 要求 `offer.teaching_session_id === basename(sessionPath)`；
- 其他会话的邀请返回 409 `teaching_offer_mismatch`（V4/V8 独立验证）；
- 当前产品正常流程不依赖跨独立会话的邀请转移；跨会话迁移未实现，登记 L12。

## 4. G01–G25 摘要

```text
PASS:  24
FAIL:  1（G11）
NOT_VERIFIED: 0
BLOCKED: 0
```

重点门禁：

| 门禁 | 结果 | 本轮复核方式 |
|---|---|---|
| G06 邀请绑定教学完成事实 | PASS | 非 stream N01 + 上一轮 V0 |
| G07 未完成/失败不产生邀请 | PASS | N02/N03/N04 + V2/V3 |
| G09 教学至练习权威交接 | PASS | 同一会话契约 + 浏览器 S2（上一轮独立执行） |
| **G11 实时课程及会话写入资格复查** | **FAIL** | 本轮 C03 复核（见下） |
| G13 同一记录锁校验与提交 | PASS | 上一轮 C01/C04 屏障 + 代码审查 |
| G18 真实教学至正式作答链路 | PASS | 上一轮 V0（教学→邀请→冻结→作答） |
| G21 未提前实现 B2/B3 | PASS | 代码搜索，无新增诊断评分/修复证据 |

完整矩阵见 `acceptance-matrix.md`。

## 5. C03 复核（main 当前内容）

本轮重新运行独立 HTTP 脚本（`assets/concurrency/c03-recheck-full.json`）：

```json
"C03": {
  "archive": 200,
  "status": 200,
  "error": null,
  "questions": 1,
  "control": {
    "archive": 200,
    "new_request_status": 409,
    "new_request_error": "session_archived",
    "questions": 0
  }
}
```

- 旧请求在生成暂停期间归档会话后仍提交 1 题；
- 新请求在同样归档状态下被 409 `session_archived` 拒绝，题目 0；
- 证明归档已生效，缺陷在生成后的会话写入资格复查。

代码位置：`server/routes/sessions.ts` 的 `revalidateRepairTarget` 未检查 `isSessionManuallyArchived`；`record-store.ts` 的 `commitQuestion` 只检查 `sessionExists()`（文件仍存在）。

## 6. 工程检查

本轮未修改生产代码（`git status` 仅新增审查目录）。复用候选版本已绑定的证据：

| 检查 | 结果 | 证据 |
|---|---|---|
| 定向回归 | 43 文件 / 851 用例 / 0 失败 | `docs/e5/E5.2-B1-Final/assets/targeted-tests/targeted-regression.txt` |
| 全量（研发） | 244 文件 / 3020 通过 / 0 失败 / 3 跳过 | `docs/e5/E5.2-B1-Final/assets/full-suite/full-suite.txt` |
| 全量（独立） | 244 文件 / 3019 通过 / 1 失败（answer-service 超时）/ 3 跳过 | `docs/e5/E5.2-B1-Final-Review/assets/tests/full-suite-review.txt` |
| answer-service 单文件复跑 | 两次 34/34 | `.../answer-service-rerun-1.txt`、`-2.txt` |
| 后端 tsc | exit 0 | `.../typecheck/backend-review.txt` |
| 前端 tsc | exit 0 | `.../typecheck/frontend-review.txt` |
| 生产构建 | exit 0 | `.../build/build-review.txt` |
| 浏览器 | 8/8，pageerror 0 | `docs/e5/E5.2-B1-Final-Review/assets/browser/browser-run.txt` |
| 本轮非 stream | N01–N05 全部通过 | `assets/non-stream/n-results.json` |
| 本轮 C03 复核 | FAIL（200/1 题） | `assets/concurrency/c03-recheck-full.json` |

## 7. 是否允许创建 PR / 封存

- **不允许封存**；
- 不创建新的 PR，不修改 main，不合并；
- C03 修复并重新验收通过前，不进入 B2。

## 8. 修复建议（不在本轮实施）

1. 在 `revalidateRepairTarget` 中增加 `isSessionManuallyArchived(ctx.dataDir, basename(sessionPath))` 检查，返回 409 `session_archived`；
2. 可选：`commitQuestion` 增加 `sessionWritable` 回调，在 `runExclusive` 内检查；
3. 补真实 HTTP C03 用例与"归档后新请求 409"对照；
4. 重新跑 G11、C01/C02/C04/C05、全量、tsc、build、浏览器。

## 9. 材料位置

```text
docs/e5/E5.2-B1-Seal/
  seal-report.md
  git-tree-verification.md
  non-stream-validation.md
  session-contract.md
  acceptance-matrix.md
  known-limitations.md
  assets/git/git-tree-verification.txt
  assets/non-stream/review-n.mjs
  assets/non-stream/n-results.json
  assets/concurrency/c03-recheck-full.json
  assets/concurrency/c03-recheck.stderr.txt
```

未覆盖或修改 `docs/e5/E5.2-B1-Final/` 与 `docs/e5/E5.2-B1-Final-Review/` 的历史证据。
