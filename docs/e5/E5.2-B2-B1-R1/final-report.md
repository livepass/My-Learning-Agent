# E5.2-B2-B1-R1 最终报告

> 本轮只修正三个缺陷：F01 实质性矛盾保护不完整、F02 逐指标 Schema 不完整、
> F03 持久化完整性校验不充分。所有数字可在 `assets/` 原始日志中复核；未验证项
> 标注 NOT_VERIFIED，不以研究文档代替生产运行证据。

## 1. 缺陷复现

三个缺陷都在修正前的候选代码（`c5f4e9c`）上用确定性输入复现，原始输出保存在
`assets/reproduction-before/`，修正后重跑保存在 `assets/reproduction-after/`。

| 缺陷 | 修正前 | 修正后 |
|---|---|---|
| F01 关键组部分支持 | `correct_understanding` | `partial_understanding`（`incomplete_signature_support=true`） |
| F02 注入 `misconception_id` / `side` / `material_conflict` / 未知字段 | 静默接受 | `MALFORMED_OUTPUT` |
| F02 数字 / null / 数组引文 | 被当成空引文降级 | `MALFORMED_OUTPUT`（受控失败） |
| F03 有计划无目标 / kind 不一致 / 描述快照不一致 / 诊断哈希不一致 | 接受 | `RECORD_CORRUPT` |

详见 `defect-reproduction.md`。

## 2. F01 修正

- 新增服务端推导量 `incomplete_signature_support` 与审计字段
  `incomplete_signature_groups`。
- 阶梯改为 `¬S ∧ R ∧ ¬C ∧ ¬U → correct_understanding`。
- 只认 qualified `supported`；weak / paraphrase / inference / not_observed /
  无效引文都不计入。
- F01-01…F01-12 全部与预期一致；F01-02/03/09 走通真实生成 → 评分 → 持久化链路。

详见 `conflict-protection.md`。

## 3. F02 修正

- 逐指标对象改为闭合白名单（四个字段）。
- 引文类型错误与来源不足分开：前者拒绝，后者降级。
- 保留 `provenance` / `verdict` 专用拒绝码。
- HTTP 验证：422 `invalid_assessment`、`evaluation_failed`、作答保留、无部分诊断、
  无提前证据、重试成功、attempt 行数不变。

详见 `strict-schema-validation.md`。

## 4. F03 修正

- `validateQuestionDiagnosticBinding`：计划 ↔ 题目 ↔ 验证目标（含描述快照、题型）。
- `validateDiagnosisBinding`：诊断 ↔ 作答 ↔ 答案哈希。
- 三个边界共用同一规则：题目提交、记录读回、评分快照。

详见 `persistence-integrity.md`。

## 5. 决策表

32 个布尔组合穷举，另用真实计划穷举 1024 个逐指标向量得到 12 个可达形状。
布尔互斥与可达性分开登记，不把前者当成系统正确性证明。

详见 `decision-table.md`。

## 6. 回归

- B1 四套件 28/28，文件未改动。
- 双轨独立性：普通 `correct` 与三种诊断并存。
- T12 四种结论 finalize 后证据均无 `misconception_id`。
- Provider 调用：每场景 1 生成 + 1 评分；重放 0 次。

详见 `regression-validation.md`、`b3-isolation.md`。

## 7. 工程验证

- 定向：14 文件 / 278 例 / 0 失败 / exit 0。
- 全量：`--maxWorkers=2`，见 `engineering-validation.md` 第 2 节。
- TypeScript：前后端 exit 0。
- 构建：exit 0。
- 浏览器：15/15，7 张截图（新增部分理解场景）。

## 8. 交付信息

| 项 | 值 |
|---|---|
| Branch | `feat/e52-b2-diagnostic-assessment` |
| Parent Commit SHA | `c5f4e9cfa2cb1d0cf36de01adad7577f2586ad87` |
| Candidate Commit SHA | 交付 HEAD（`git rev-parse HEAD`） |
| Candidate Git Tree SHA | 同上提交的 tree |
| Remote Main Commit SHA | `4c21b7e4777951f46935b4df03ce8595f17102de`（未修改） |
| Production files changed | 8（`diagnostic-plan.ts` 未改，仅被引用） |
| Test files changed | 4（2 修改 + 2 新增） |
| F01 Reproduction Result | 复现成功 |
| F01 Fix Result | 12/12 契约用例 + 3 条服务链路通过 |
| F02 Reproduction Result | 复现成功（4 类字段被接受、3 类引文被误归一） |
| F02 Fix Result | 14/14 契约用例 + 2 例 HTTP 通过 |
| F03 Reproduction Result | 复现成功（4 类篡改被接受） |
| F03 Fix Result | 9/9 复现用例 + 16 例持久化用例通过 |
| Targeted Test Result | 14 文件 / 278 例 / 0 失败 |
| Full-suite Result | 253 文件 / 3144 passed / 3 skipped / 0 failed / exit 0（`--maxWorkers=2`） |
| Browser Result | 15/15，0 失败 |
| TypeScript Result | 前后端 exit 0 |
| Build Result | exit 0 |
| Acceptance Matrix Result | G01–G30 全部 PASS，3 项 NOT_VERIFIED |

## 9. 已知限制

- 保守降级可能把「其实已经理解、只是没说全」的作答降为部分理解。
- 服务端不能判断引文语义、不能区分替代表达与关键矛盾。
- 旧记录无法区分「本来没有计划」与「计划被删」。
- 真实模型效果未验证。

详见 `known-limitations.md`。

## 10. 状态

```
E52_B2B1_R1_IMPLEMENTATION_PASS
MATERIAL_CONFLICT_PROTECTION_HARDENED
DIAGNOSTIC_SCHEMA_CLOSED
PERSISTENCE_BINDING_HARDENED
B1_REGRESSION_PASS
B3_ISOLATION_PASS
READY_FOR_INDEPENDENT_REVIEW
REAL_MODEL_EFFECTIVENESS_NOT_VERIFIED
B3_NOT_STARTED
```

该状态仅代表研发方完成任务，不代替独立验收。未创建 PR、未修改 main、未开始 B3。
