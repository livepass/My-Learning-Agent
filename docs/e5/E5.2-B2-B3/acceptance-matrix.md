# E5.2-B2-B3 验收矩阵 G01–G30

状态只允许 `PASS` / `FAIL` / `NOT_VERIFIED` / `BLOCKED`。未完成人工审核、模型配置确认
或调用预算授权时，对应门禁不得标 PASS。

| 门禁 | 验收内容 | 结论 | 证据 |
|---|---|---|---|
| G01 | Git 基准及源码冻结 | PASS | `baseline-audit.md`；`assets/git/baseline.txt`；生产零改动 |
| G02 | B2-B2 剩余语义样例修正 | PASS | `phase-zero-evidence-closure.md`；M01–M08 8/8 |
| G03 | 双轨语义合理性补充 | PASS | `assets/phase-zero/dual-track/combinations.json` 7/7，含 rationale |
| G04 | 真实权威误区身份隔离 | PASS | `assets/phase-zero/authority-isolation.json`；两条链身份全等 |
| G05 | 四状态真实画像隔离 | PASS | 同上 `four_verdicts`；状态 `active → active` |
| G06 | 人工标注规范冻结 | PASS | `annotation-guideline.md` |
| G07 | 48 条正式样本完成人工审核 | **BLOCKED** | 48 条均为 `pending`；需人类标注者 |
| G08 | 人工标签先于模型输出冻结 | PASS（协议） | 候选标签在实验前生成；正式冻结待 G07 |
| G09 | E0 原生与代理指标明确区分 | PASS | `baseline-fairness.md` 第 3 节；`fixed-question-results.md` |
| G10 | E1 公平直接诊断基准 | PASS | `baseline-fairness.md`；E1 拿到目标与四类定义 |
| G11 | E2 复用冻结生产机制 | PASS | 适配器调用 `parseAssessmentCandidate` + `evaluateDiagnosis`；`baseline-audit.md` 第 3 节 |
| G12 | 同模型、同题目、同作答对照 | PASS（协议） | `experiment-protocol.md`；fixture 已按此执行 |
| G13 | 计划生成不访问测试答案及标签 | PASS（协议） | `planProposalPrompt` 只含题目/rubric/目标 |
| G14 | 十二份真实计划冻结 | **NOT_VERIFIED** | 真实模型计划未生成 |
| G15 | 144 次主评分实验按协议完成 | **NOT_VERIFIED** | 未执行 |
| G16 | 无效输出与失败样本完整登记 | PASS（机制） | 指标脚本记录 `failures`；真实运行后填数 |
| G17 | 主指标计算正确 | PASS | `scripts/e52-b2b3-metrics.mts` 从原始日志重算，与实验脚本一致 |
| G18 | 高风险误判分析 | PASS（机制） | A/B/C/D 已实现；fixture 值为 0，待真实运行 |
| G19 | 引文真实性分析 | PASS（机制） | `assets/quote-review/`；子串检查 120/120 |
| G20 | 引文语义正确性分析 | **BLOCKED** | 需人工逐条审核；`semantic_review: pending` |
| G21 | 计划语义质量审核 | **BLOCKED** | 审核表已生成，结论 pending |
| G22 | 普通评分保护分析 | PASS（机制） | `ordinary-scoring-regression.md`；定向 222 例通过 |
| G23 | 真实模型重复性验证 | **NOT_VERIFIED** | 未执行 |
| G24 | 出题质量独立验证 | **NOT_VERIFIED** | 未执行 |
| G25 | 完整链路真实模型验证 | **NOT_VERIFIED** | 生产链路已用 fixture 验证；真实模型未执行 |
| G26 | Token、调用次数及延迟分析 | **NOT_VERIFIED** | fixture 无 usage；真实运行后填 |
| G27 | 失败机制归因 | PASS（流程） | `failure-attribution.md`；暂无真实失败样本 |
| G28 | B3 隔离保持 | PASS | 证据无 `misconception_id`；状态未推进 |
| G29 | 原始证据与源码版本绑定 | PASS | `assets/git/baseline.txt`；每 case 日志含 Prompt hash 与输出 |
| G30 | 未越界修改生产机制 | PASS | 生产代码零改动；无 PR、无 main 改动、未启动 B3 |

## 汇总

- PASS：20
- FAIL：0
- NOT_VERIFIED：7（真实模型主实验、计划、重复性、出题、完整链路、成本、计划冻结）
- BLOCKED：3（人工审核相关：G07、G20、G21）

## 研究结论

```
INSUFFICIENT_EVIDENCE
```

真实模型实验未执行，不能判定 E2 相对 E1 的优劣。工程与协议已就绪。

## 授权状态

```
READY_FOR_REAL_MODEL_EXECUTION
EXECUTION_APPROVAL_PENDING
```
