# E5.2-B2-B1 历史兼容与恢复

原始数据：`assets/http-tests/history.json`、`assets/http-tests/recovery.json`。

## 1. 兼容矩阵

| 记录形态 | 读取 | 评分 | 诊断 | 证据 |
|---|---|---|---|---|
| B2-B1 之前的普通题（无 `diagnostic_plan`） | ✅ | ✅ 普通路径 | 不产生 | 不变 |
| B2-B1 之后的普通题 | ✅ | ✅ 普通路径 | 不产生 | 不变 |
| B2-B1 之前的验证题（有 `repair_target`，无计划） | ✅ | ✅ 普通路径 | 不产生 | 不变 |
| 本轮验证题（有计划） | ✅ 校验计划 | ✅ 双轨 | 产生 | 不变（T12） |
| 计划与题目不一致 | ❌ `RECORD_CORRUPT` | — | — | — |
| 不支持的 `diagnostic_version` | ❌ `RECORD_CORRUPT` | — | — | — |

「B2-B1 之前的验证题」不需要补计划：计划只在生成时冻结，历史题没有就是没有，
评分按普通题处理。这正是「计划可选」的用意——**不能把没有计划的历史题读成损坏**，
也不能为它补造计划。

## 2. H01–H07 结果

| 编号 | 场景 | 结果 |
|---|---|---|
| H01 | 普通题无计划：读取 | 题目无 `diagnostic_plan` |
| H02 | 普通题无计划：评估 | 200，`result: correct`，`diagnosis: null` |
| H03 | 验证题有计划：评估 | 200，`diagnosis.verdict: correct_understanding` |
| H05 | `recoverState` 公共视图 | `attempts[].diagnosis` 只含 `{verdict, learner_summary}` |
| H06 | 篡改计划 `question_version` | 读取 `RECORD_CORRUPT` |
| H07 | 篡改 `diagnostic_version` 为 `d9` | 读取 `RECORD_CORRUPT` |

H04（历史诊断在重读后仍属于同一次作答）由 H05 与浏览器 W11 覆盖：刷新后诊断与
题目一起从服务端恢复，而不是来自内存。

## 3. 异常恢复

见 `experiment-results.md` 第 4 节。要点：

- Provider 失败、超时、无法解析、评估非法、缺观察 → 全部进入既有
  `evaluation_failed`，`diagnosis_written: false`，可显式重试。
- 重试使用**原冻结题目与计划**，`attempt_count` 保持 1，只写一条诊断。
- 重复评估是幂等重放，不产生第二次模型调用，不重复写诊断。
- 持久化失败时 attempt 停在 `evaluating`，由既有恢复逻辑处理；不会留下半个诊断。
- 进程重启后新 store 读取同一记录，诊断仍在。

## 4. 并发

同一 attempt 两个并发评估：一个 200、一个 409 `learning_conflict`；模型调用 1 次；
attempt 1 条；诊断 1 条（`assets/concurrency/two-evaluations.json`）。

## 5. B1 回归

四套 B1 测试全部通过（`assets/targeted-tests/targeted.txt`）：

| 套件 | 结果 |
|---|---|
| `server.e52-b1-verification.test.ts` | 10/10 |
| `e52-b1f-specialized.test.ts` | 9/9 |
| `e52-b1f-repro.test.ts` | 5/5 |
| `server.g11-commit-boundary.test.ts` | 4/4 |

这些文件的唯一改动是 fixture 模型对验证题补上 `diagnostic_plan_proposal`。
断言、跳过数、超时值均未放宽；`git diff` 可逐行核对。
