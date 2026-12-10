# E5.2-B2-B2 验收矩阵 G01–G40

状态只允许 `PASS` / `FAIL` / `NOT_VERIFIED` / `BLOCKED`。门禁编号与任务书第十二节一致。
每条结论指向生产代码、测试代码、原始日志或真实持久化记录之一。

| 门禁 | 验收内容 | 结论 | 主要证据 |
|---|---|---|---|
| G01 | Git 基准、分支及修改范围确认 | PASS | `baseline-audit.md`；`assets/git/baseline.txt`；生产 3 文件、测试 4 文件；禁止文件为空 |
| G02 | 完整生产信息流源码追踪 | PASS | `production-information-flow.md`；`assets/source-trace/symbols.txt`；`assets/diagrams/information-flow.mmd` |
| G03 | S01 修正前异常复现 | PASS | `assets/reproduction-before/S01-summary-before.json`：S01-02/03/04/06/09/10 均 200、`evaluated`、Provider 看到计划 A |
| G04 | 单一权威评分快照 | PASS | `answer-service.ts` 的 `scoringQuestion`；`diagnostic-snapshot.test.ts` 11 例 |
| G05 | 两份冻结题目一致性保护 | PASS | `sameQuestionSnapshot`；S01-02…S01-11 全部 409 |
| G06 | 快照异常时不调用 Provider | PASS | `assets/reproduction-after/S01-summary-after.json`：`provider_calls = 0`、`answer_saved`；R11 `evaluation_attempts = 0` |
| G07 | 历史记录兼容 | PASS | S01-01（两份一致）与 S01-12（普通题两份都无计划）正常评分 |
| G08 | S02 修正前异常复现 | PASS | `assets/reproduction-before/S02-cases-before.json`：S02-02/03/04/05/06 被接受 |
| G09 | 空引文字段严格拒绝 | PASS | `diagnostic-derive.ts` 的 `hasQuote`；S02 7 例；HTTP 422 |
| G10 | 合法引文资格规则保持 | PASS | S02-09/10/11：合法引文、缺失引文、超长引文规则不变 |
| G11 | R1 正向证据规则保持 | PASS | `diagnostic-derive.test.ts` 既有 F01/F02 用例全部保留并通过 |
| G12 | 不完整误区关键证据保护 | PASS | `incomplete_signature_support`；R1 F01 用例；M06 |
| G13 | 误区关键证据优先级保持 | PASS | `verdictFromBasis` R2 短路未改；M02/M05 |
| G14 | 决策规则及互斥性保持 | PASS | `verdictFromBasis` diff 为空；`diagnostic-contract-regression.md` |
| G15 | 语义一致的确定性实验 | PASS | `assets/semantic-fixtures/M01-M08.json`：8/8 |
| G16 | 跨领域工程适用性 | PASS | `assets/contract-tests/cross-domain.json`：12/12；`cross-domain-validation.md` 明确不声称真实模型能力 |
| G17 | 教学到验证邀请完整链路 | PASS | `server.e52-b2b2-e2e.test.ts` 第 1 例；`end-to-end-validation.md` |
| G18 | 题目与计划共同冻结 | PASS | e2e 冻结断言；`question-freeze.md` |
| G19 | 同知识点不同误区隔离 | PASS | `assets/end-to-end/isolation.json`；`question-freeze.md` 第 4 节 |
| G20 | Provider 输入与服务端推导一致 | PASS | S01 后 `scoringQuestion` 同时用于 Prompt、解析、rubric 与诊断；S01-02…10 复现证明修正前不一致 |
| G21 | 普通学习路径保持 | PASS | e2e 普通题无诊断；`scoring.ts` 未改；`ordinary-learning-regression.md` |
| G22 | 双轨评分独立性 | PASS | `assets/http-tests/dual-track.json`：7/7 |
| G23 | Provider 调用次数保持 | PASS | `assets/http-tests/provider-counts.json`：正常 1+1，重放 0 |
| G24 | 受控评价失败 | PASS | R05–R10；S02 HTTP 422 `invalid_assessment`、作答保留、无部分诊断 |
| G25 | 重试及进程恢复 | PASS | R12（`evaluation_attempts = 2`、attempt 行数 1）、R16–R18；`assets/recovery/recovery.json` |
| G26 | 并发与幂等 | PASS | `assets/concurrency/concurrent-evaluations.json`：1 成功 + 1 冲突、1 次调用、1 份诊断；R13–R15 |
| G27 | 持久化诊断身份完整性 | PASS | `persistence-integrity.md`；`validateRecord` 读回校验；四种结论 evaluate→finalize |
| G28 | 正式学习证据不重复 | PASS | R15 重复 finalize 重放；R18 重启后 finalize 只写一次；e2e 重放 `replayed = true` |
| G29 | B1 权威机制回归 | PASS | 四套件 28/28；文件未改动；`b1-regression.md` |
| G30 | G11 归档竞态保护 | PASS | `server.g11-commit-boundary.test.ts` 4/4；全量运行通过 |
| G31 | B3 专项证据隔离 | PASS | 四种结论证据无 `misconception_id`；`b3-isolation.md` |
| G32 | 误区生命周期隔离 | PASS | `assets/profile-snapshots/*.before/after.json`：`active → active`；e2e 目标仍 `active` |
| G33 | 公共 API 投影边界 | PASS | 仅 `{verdict, learner_summary}`；e2e 键集合断言；浏览器 W15 |
| G34 | 前端状态及浏览器验收 | PASS | 18/18；`assets/browser/`；`api-and-ui-validation.md` |
| G35 | 定向测试通过 | PASS | 17 文件 / 317 例 / 0 失败 / exit 0 |
| G36 | 全量测试通过 | PASS | 256 文件 / 3183 passed / 3 skipped / exit 0（`--maxWorkers=2`）；抖动文件复核 46/46 |
| G37 | 前后端 TypeScript 通过 | PASS | 两个 `tsc --noEmit` exit 0 |
| G38 | 生产构建通过 | PASS | `npm run build` exit 0 |
| G39 | 证据与候选提交绑定 | PASS | `final-report.md` 给出 Tested Source / Delivery 的 Commit 与 Tree SHA |
| G40 | 未越界开展后续研发 | PASS | 无 PR、无 main 改动、无 force push、无 B3、未跑 E0/E1/E2 |

## 明确未验证（NOT_VERIFIED）

| 项 | 原因 |
|---|---|
| 真实模型诊断准确率 | 只用确定性 fixture；E0/E1/E2 未执行 |
| 计划语义质量 | 同上 |
| 跨领域真实模型能力 | fixture 不构成模型能力证据 |
| 保守降级对学习者的影响 | 未做学习者实验 |
| 诊断措辞的教学效果 | 未做教学效果实验 |
| 提示曝光来源 | 生产尚无曝光记录来源 |

## 汇总

- PASS：40
- FAIL：0
- NOT_VERIFIED：6（均属「真实模型 / 教学效果」范畴，不计入门禁失败）
- BLOCKED：0
