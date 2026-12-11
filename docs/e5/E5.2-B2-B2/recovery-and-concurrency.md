# 恢复与并发

原始数据：`apps/learning-agent/src/learning/diagnostic-recovery.test.ts`（16 例 +
并发 2 例）；`assets/recovery/`、`assets/concurrency/`。

## 1. R05–R10：失败路径

| 编号 | 输入 | 结果 |
|---|---|---|
| R05 | Provider 返回错误 | `evaluation_failed`，可重试，无诊断 |
| R06 | Provider 超时 | `evaluation_failed`，错误码为超时 |
| R07 | 输出不可解析 | 422 `invalid_assessment`，作答保留 |
| R08 | 缺少 observations | 整份评估失败，无部分诊断 |
| R09 | 未知指标 id | 拒绝 |
| R10 | 禁止携带 quote 的观察带了 quote | 拒绝（S02） |

失败后 attempt 停在 `evaluation_failed`，`progress.assessment` 不存在。

## 2. R11–R18：恢复与幂等

| 编号 | 场景 | 结果 |
|---|---|---|
| R11 | 冻结快照分叉 | 0 次 Provider 调用，`evaluation_attempts === 0`，仍 `answer_saved` |
| R12 | 失败后显式重试 | 一次评分、一份诊断、`evaluation_attempts === 2`、attempt 行数 1 |
| R13 | 重复提交同一作答 | 复用 attempt，不新增 |
| R14 | 重复 evaluate | 重放，0 次额外调用，不新增诊断 |
| R15 | 重复 finalize | 重放，不重复写证据 |
| R16 | 进程死亡留下 `evaluating` | 恢复后重新评分一次 |
| R17 | 新 store 实例（重启） | 读到同一诊断 |
| R18 | 重启后 finalize | 证据恰好一次 |

`assets/recovery/recovery.json`（真实服务）：

```json
{
  "failed":  { "ok": false, "error": "model_error", "stage": "evaluation_failed", "diagnosis": null },
  "retried": { "ok": true, "verdict": "correct_understanding", "stage": "evaluated",
               "evaluation_attempts": 2, "attempt_count": 1 }
}
```

## 3. 并发

两个并发 evaluate 打在同一 revision：

`assets/concurrency/concurrent-evaluations.json`：

| 项 | 结果 |
|---|---|
| 结果 | 一个成功、一个 `409 learning_conflict` |
| 评分调用 | 1 |
| 诊断数量 | 1 |
| attempt 最终阶段 | `evaluated` |

`diagnostic-recovery.test.ts` 的并发 describe 同样断言「至少一个成功、1 次模型调用、
1 份诊断」，并验证暂停的检查点不阻塞另一个能完成的评估。

## 4. 一致性保证来自哪里

- 写入串行化：`serializeFinalize` 与 `LearningRecordStore` 的单写者。
- 乐观并发：`expectedRevision` / `checkpoint.revision` 不符即 409。
- 评分幂等：`replayed` 分支不调用模型。
- 快照校验在模型调用之前（S01），所以分叉不会消耗重试预算。
