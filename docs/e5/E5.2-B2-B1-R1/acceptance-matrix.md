# E5.2-B2-B1-R1 验收矩阵 G01–G30

状态只允许 `PASS` / `FAIL` / `NOT_VERIFIED` / `BLOCKED`。
每条结论指向生产代码、测试代码、原始日志或真实持久化记录之一。

| 门禁 | 结论 | 主要证据 |
|---|---|---|
| G01 Git 基准及修改范围 | PASS | `baseline-audit.md`；`assets/git/baseline.txt`；禁止文件为空 |
| G02 F01 修正前缺陷复现 | PASS | `assets/reproduction-before/F01-before.json`：`correct_understanding` |
| G03 不完整误区关键证据保护 | PASS | `incomplete_signature_support`；F01-02/F01-05；服务链路 F01-02 |
| G04 合理替代表达与实质矛盾边界 | PASS | F01-08/F01-09；`conflict-protection.md` 第 1 节 |
| G05 R1 原有正向证据规则保持 | PASS | R01–R08、D11–D17 用例未改；`diagnostic-derive.test.ts` 全绿 |
| G06 误区关键证据优先级保持 | PASS | F01-03/F01-10；R2 短路 |
| G07 更新后的诊断决策互斥 | PASS | 32 组合穷举 + 1024 向量可达分析；`decision-table.md` |
| G08 F02 修正前缺陷复现 | PASS | `assets/reproduction-before/F02-before.json`：F02-01/02/05/06 被接受 |
| G09 逐指标字段严格白名单 | PASS | `RAW_JUDGMENT_KEYS`；F02-01…06 |
| G10 引文运行时类型检查 | PASS | F02-07/08/09 → `MALFORMED_OUTPUT` |
| G11 权威字段注入拒绝 | PASS | F02-02/03/04/05/06 |
| G12 非法评分受控失败及恢复 | PASS | `server.e52-b2b1r1-http.test.ts`；`assets/recovery/recovery.json` |
| G13 F03 修正前缺陷复现 | PASS | `assets/reproduction-before/F03-before.json`：F03-04/08/09/12 被接受 |
| G14 冻结计划与权威目标完整绑定 | PASS | `validateQuestionDiagnosticBinding`；三处边界 |
| G15 作答快照与专项诊断身份绑定 | PASS | `validateDiagnosisBinding`；F03-12 三例；评分快照 409 |
| G16 历史兼容及异常记录保护 | PASS | F03-01/02/03/10；`persistence-integrity.md` 第 4 节 |
| G17 持久化恢复与幂等 | PASS | F03-13/14；R-DUPLICATE/R-RESTART |
| G18 B1 权威机制回归 | PASS | B1 四套件 28/28；文件未改动 |
| G19 G11 归档竞态回归 | PASS | `server.g11-commit-boundary.test.ts` 4/4 |
| G20 普通评分算法保持 | PASS | `scoring.ts` 仅在有计划时追加段；`scoring.test.ts` 10/10 |
| G21 双轨评分独立性 | PASS | `service-cycles.json`：普通 correct + 三种诊断并存 |
| G22 Provider 调用次数保持 | PASS | `provider-input/` 每场景 1 生成 + 1 评分；R-DUPLICATE 0 次 |
| G23 B3 隔离 | PASS | `t12-isolation.json` 四种结论，证据无 `misconception_id` |
| G24 公共 API 及前端投影 | PASS | 仅 `{verdict, learner_summary}`；浏览器 W02/W05/W08b |
| G25 定向测试通过 | PASS | 14 文件 / 278 例 / exit 0 |
| G26 全量测试通过 | PASS | `--maxWorkers=2`：253 文件 / 3144 passed / 3 skipped / 0 failed / exit 0；两个抖动文件定向复核 46/46 |
| G27 前后端 TypeScript 通过 | PASS | 两个 `tsc --noEmit` exit 0 |
| G28 生产构建通过 | PASS | `npm run build` exit 0 |
| G29 浏览器验收及原始证据 | PASS | 15/15，7 张截图，`assets/browser/` |
| G30 未扩大研发范围 | PASS | 禁止文件为空；无 PR、无 main 改动、无 B3 |

## 明确未验证（NOT_VERIFIED）

| 项 | 原因 |
|---|---|
| 真实模型能否正确区分替代表达与关键认知矛盾 | 本轮只做确定性 fixture；E0/E1/E2 未执行 |
| 保守降级对学习者体验的实际影响 | 未做学习者实验 |
| 提示曝光来源 | 生产尚无曝光记录来源 |

## 汇总

- PASS：30
- FAIL：0
- NOT_VERIFIED：3（均属「真实模型/教学效果」范畴）
- BLOCKED：0
