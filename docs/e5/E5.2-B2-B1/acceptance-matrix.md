# E5.2-B2-B1 验收矩阵 G01–G30

状态：`PASS` / `FAIL` / `NOT_VERIFIED` / `BLOCKED`。
每条结论都指向生产代码、测试代码、原始日志或真实持久化记录之一。

| 门禁 | 结论 | 主要证据 |
|---|---|---|
| G01 Git 基准与冻结边界 | PASS | `baseline-audit.md`、`assets/git/refs.txt`；禁止文件未改动 |
| G02 诊断契约类型落位、无循环依赖 | PASS | `diagnostic-contract.md` 第 1 节；`memory ← learning` 方向未变 |
| G03 计划运行时校验接受 `unknown` | PASS | `diagnostic-plan.test.ts` 16 例；A01–A15 15/15 |
| G04 计划身份服务端写入、模型不可替换 | PASS | `assembleDiagnosticPlan`；A 的 identity 断言；`diagnostic-assessment.test.ts` 第 1 例 |
| G05 普通题不生成计划、Prompt/持久化不变 | PASS | `plan-freeze.md` 第 3 节；D 的 `generation_prompts`；H01/H02 |
| G06 验证题必须带计划，缺失走受控失败 | PASS | `diagnostic-assessment.test.ts` 第 3 例；`plan-freeze.md` 第 4 节 |
| G07 计划与题目在同一记录写入中冻结 | PASS | `record-store.ts` `commitQuestion`；`validateRecord`；`persistence-and-projection.md` |
| G08 计划与 B1 目标/题目身份一致 | PASS | `question-service.ts` 6b；`validateRecord`；H06 |
| G09 B1 保护（邀请/目标/课程/归档/幂等）未退化 | PASS | B1 四套件 28 例全绿；`assets/targeted-tests/targeted.txt` |
| G10 评分仍为一次调用、无双轨额外调用 | PASS | `answer-service.ts` 单一 `complete`；R-DUPLICATE `model_calls_second: 0` |
| G11 普通评分 Prompt 与逻辑不变 | PASS | `scoring.ts` 仅在 `diagnostic_plan` 存在时追加段；D 的 `scoring_prompts` |
| G12 诊断输出闭集解析 | PASS | `parseAssessmentCandidate`；`diagnostic-assessment.test.ts` 缺观察 → `invalid_assessment` |
| G13 证据资格（引文子串、降级、拒绝码） | PASS | B01–B10 10/10；`evidence-qualification.md` |
| G14 §6.3 正面证据只来自正确侧合格证据 | PASS | C10/C11；`diagnostic-derive.test.ts` positive-source 用例 |
| G15 §6.4 实质矛盾保护 | PASS | C07/C08/C09；`decision-tables.md` |
| G16 判定阶梯互斥、每个输入唯一结论 | PASS | 16 组合穷举；`assets/decision-tables/boolean-space.json` |
| G17 R01–R08 固定场景无回归 | PASS | `diagnostic-derive.test.ts` R01–R08 |
| G18 §6.5 引文必须来自当前作答 | PASS | B02；`diagnostic-derive.test.ts` 降级用例 |
| G19 §6.6 D17-2 能力边界如实登记 | PASS | `evidence-qualification.md` 第 5 节；`dual-track-scoring.md` 第 9 节 |
| G20 诊断持久化字段完整（T08） | PASS | `persistence-and-projection.md` 第 2 节；`assets/attempt-snapshots/*` |
| G21 重试/幂等/重放不重复诊断 | PASS | R-RETRY / R-DUPLICATE / 并发实验 |
| G22 公共投影只含 `{verdict, learner_summary}` | PASS | `publicAttemptView`；`diagnostic-assessment.test.ts` 投影用例；W02/W05 |
| G23 诊断失败走既有失败/重试路径 | PASS | R-PROVIDER/R-TIMEOUT/R-INVALID-*/R-MISSING-OBS |
| G24 历史记录兼容（无计划 / 旧验证题 / 损坏计划） | PASS | H01–H07 |
| G25 异常恢复（6 类） | PASS | `experiment-results.md` 第 4 节 |
| G26 B3 隔离：诊断不推进误区状态 | PASS | `assets/evidence-events/T12-isolation.json`；`b3-isolation.md` |
| G27 跨领域工程适用性（非模型能力） | PASS | E 的 12 例接线一致；`experiment-results.md` 第 3 节明确限定 |
| G28 浏览器真实前后端（浅色/深色/390px/无未捕获错误） | PASS | `assets/browser/browser-summary.json` 14/14；6 张截图 |
| G29 定向测试、全量测试、tsc、build、git 检查 | PASS | 定向 12 文件 / 233 例全绿；全量 `--maxWorkers=2` 251 文件 / 3099 passed / 0 failed / exit 0（默认并发的时序抖动与单独重跑 46/46 见 `acceptance.md` 第 2 节）；`assets/{targeted-tests,full-suite,typecheck,build,git}/` |
| G30 未越界（未改禁止文件、未建 PR、未改 main、未实现 B3） | PASS | `assets/git/refs.txt`；`b3-isolation.md` 第 4 节 |

## 明确未验证（NOT_VERIFIED）

| 项 | 原因 |
|---|---|
| 真实模型在真实教学中的诊断准确率 | 本轮只做确定性 fixture 实验；E0/E1/E2 未执行 |
| 诊断措辞对学习者的实际教学效果 | 未做学习者实验；不得用 fixture 结果声称效果 |
| 提示曝光来源 | 生产尚无曝光记录来源，`hint_level = 0` 不能证明独立完成 |
| 计划语义质量（指标是否真的抓住该误区） | 只验证结构与判定一致性，语义质量留给真实模型评审 |

## 汇总

- PASS：30
- FAIL：0
- NOT_VERIFIED：4（均为「真实模型/教学效果」范畴，不属于本轮工程验收范围）
- BLOCKED：0
