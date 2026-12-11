# 回归验证

原始数据：`assets/targeted-tests/targeted.txt`、`assets/http-tests/`、
`assets/evidence-events/`、`assets/provider-input/`。

## 1. B1 权威机制

四个既有套件全绿：

| 套件 | 用例 | 结果 |
|---|---|---|
| `server.e52-b1-verification.test.ts` | 10 | 通过 |
| `e52-b1f-specialized.test.ts` | 9 | 通过 |
| `e52-b1f-repro.test.ts` | 5 | 通过 |
| `server.g11-commit-boundary.test.ts` | 4 | 通过 |

本轮**没有修改**这四个文件。B1 覆盖项：权威误区身份、教学完成后才产生邀请、
同知识点 M1/M2 不可替换、Provider 执行期间目标切换保护、课程归档保护、G11 会话归档、
幂等重放。

## 2. 双轨评分独立性

`assets/http-tests/service-cycles.json`：

| 场景 | 普通评分 | 专项诊断 |
|---|---|---|
| F01-02 | `correct` | `partial_understanding` |
| F01-03 | `correct` | `misconception_present` |
| F01-09 | `correct` | `correct_understanding` |

普通评分与诊断可以不同，且诊断从不回写 `result` / `score`。

## 3. B3 隔离

`assets/http-tests/t12-isolation.json`：

| 场景 | verdict | finalize | 证据含 misconception_id |
|---|---|---|---|
| T12-CORRECT | `correct_understanding` | 200 | false |
| T12-PARTIAL | `partial_understanding` | 200 | false |
| T12-MISCONCEPTION | `misconception_present` | 200 | false |
| T12-INSUFFICIENT | `insufficient_evidence` | 200 | false |

四种结论都走完 finalize，`LearningEvidence` 均无 `misconception_id`；
`assessment.diagnosis.misconception_id` 只存在于诊断记录中。

## 4. Provider 调用

`assets/provider-input/` 与 `assets/provider-output/` 记录了服务链路实验的每次调用：

- 每个场景 1 次生成 + 1 次评分；
- 没有第二次评分调用、没有审核 Provider、没有投票、没有多 Agent。

`assets/recovery/recovery.json` 的 R-DUPLICATE 显示重放时 `model_calls_second = 0`。

## 5. 普通题不受影响

`assets/contract-tests/ordinary-question.json`：普通题带 `diagnostic_observations`
仍为 422 `invalid_assessment`；普通题的生成 Prompt 与持久化格式未变
（B1 四套件与 `question-service.test.ts` 覆盖）。

## 6. 既有诊断用例

`diagnostic-derive.test.ts` 的 R01–R08、D11–D17 对应规则、C01–C12 原有用例全部保留
并通过；布尔空间从 16 组合扩展到 32 组合，原有断言未放宽。
