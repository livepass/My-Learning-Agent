# 测试源码与原始日志审查

## 1. 编号对应关系

研发材料使用 P01–P10、V01–V14、C01–C12、Q01–Q10、E01–E06，但 **C 组编号来自 B1 旧任务书**，与本轮 T05 的 C01–C10 不一致：

| 本轮 T05 | 研发材料中的位置 | 实际问题 |
|---|---|---|
| C03 会话写入资格失效 | 被映射为"C02/C03 生成期间 M1 被删除/失去资格" | 没有会话归档用例；真实 C03 未实现复查 |
| C04 M1 被删除 | 映射到 C02/C03 | 用例存在但不叫 C04 |
| C05 M1 失去资格 | 无独立编号 | 由 E05 事前失效覆盖，不是生成期间 |
| C06 offer 撤销 | 映射到 C06"实时课程绑定" | 语义不同 |
| C10 无关画像变化 | 映射到 C10"失败后重新发起" | 语义不同 |

这属于 T09 要求的"清晰对应关系"缺失，并直接导致 C03 漏测。

## 2. 测试真实性

| 检查项 | 结果 |
|---|---|
| 是否调用生产函数 | F01 测试直接调用 `resolveTrustedMisconceptionTarget` / `assessMisconceptionProvenance` / `updateProfile`；HTTP 测试启动真实 `server.ts` |
| 是否使用真实 HTTP | `server.e52-b1-verification.test.ts`、`e52-b1f-specialized.test.ts` 使用 `fetch` 访问真实端口 |
| 是否过度 Mock | 后端未 mock 生产路由/L1；Provider 为确定性 fixture（允许）；前端测试 mock API 属于正常边界 |
| 断言是否只看返回码 | 关键用例同时检查 `record.questions`、`repair_target`、`pending_repair_target`、`questions.length`、`evidence_ids`，不是只看 HTTP 状态 |
| 并发是否确定性 | 使用 Provider barrier（`holdNextCompletion` + deferred promise），不是 sleep/随机碰撞 |
| Provider 输入是否真实边界 | 捕获实际 HTTP 请求体（`providerBodies`），并在 `出题助手` 请求上过滤 |
| 是否存在名称与行为不符 | C 编号与任务书不符（见上）；`e52-b1f-repro.test.ts` 是观察型、不断言契约，不能作为通过证据 |

## 3. 修复前证据问题

`e52-b1f-repro.test.ts` 只在 `c6cf744` 存在（`git log --all` 仅一条），当前版本使用 F02 的 `teaching_offer_id` 契约；`assets/before-fix/repro.txt` 的 `R02-client-switch` 等输出与当前文件不同，说明 before-fix 来自未保留的旧版脚本，日志也未记录 Commit。研发"同一脚本前后对照"的证据链不成立。

审查用独立脚本在父提交 `465637e` 上重新复现 R01–R05，五项风险均确认（`baseline-results.json`），因此风险结论本身有效，但证据链缺陷应登记（L13）。

## 4. 原始日志核查

| 项目 | 研发日志 | 独立复核 |
|---|---|---|
| 来源安全专项 | 9/9（formal-source） | A01–A10 全部符合 |
| 教学邀请专项 | 9/9（specialized） | V0–V3/V5–V9 通过；V4 约束 |
| 并发专项 | C01/C02/C04/C05 通过 | C03 FAIL；其余通过 |
| Provider 输入专项 | Q01–Q08 通过 | Q0/Q1/Q2 + QModel 通过 |
| 定向回归 | 43 文件 / 851 用例 / 0 失败 / exit 0 | 未重跑（候选日志完整）；全量独立重跑覆盖 |
| 真实 HTTP | 9/9 + 既有 10 | 独立脚本复跑 |
| 浏览器 | 8/8 | 独立执行 8/8 |
| 全量 | 244 文件 / 3020 通过 / 0 失败 / 3 跳过 / exit 0 | 独立：244 文件 / 3019 通过 / **1 失败** / 3 跳过 / exit 1 |
| 后端 tsc | exit 0 | exit 0 |
| 前端 tsc | exit 0 | exit 0 |
| 生产构建 | exit 0 | exit 0 |

### 独立全量的 1 例失败

```text
FAIL answer-service.test.ts > P1-4 pause during evaluation does not strand the attempt
     > completes a score that finished while the checkpoint was paused
Error: Test timed out in 5000ms.
```

- 该文件不在候选 diff 范围（`answer-service.ts` 未被修改）；
- 单文件连续两次复跑均 34/34 通过（5.5s），日志 `assets/tests/answer-service-rerun-1.txt`、`-2.txt`；
- 判定为整机高并发下的既有超时抖动，登记 L08；不作为候选回归，也不掩盖 C03。

## 5. 结论

测试整体使用真实生产入口、真实持久化与确定性屏障，断言强度基本足够；但编号映射错误导致 C03（会话写入资格）完全缺测，且修复前日志与当前脚本版本不一致。测试数量不能替代该覆盖缺口。
