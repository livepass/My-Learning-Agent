# E5.2-B2-B1 实现计划与模块映射

## 1. 模块职责

| 文件 | 职责 | 新增/修改 |
|---|---|---|
| `memory/learner/types.ts` | 诊断契约类型（计划、诊断、公共投影、basis） | 修改（+146 行） |
| `learning/diagnostic-plan.ts` | 计划常量、`validateDiagnosticPlan`、`assembleDiagnosticPlan` | 新增（279 行） |
| `learning/diagnostic-derive.ts` | 证据资格、组满足、推导、判定、`evaluateDiagnosis` | 新增（405 行） |
| `learning/question-generator.ts` | 验证题的提案段、提案解析、服务端装配 | 修改（+158 / −10） |
| `learning/question-service.ts` | 步骤 6b：计划存在且身份一致 | 修改（+24） |
| `learning/scoring.ts` | `<<<DIAGNOSTIC_PLAN` 段、双轨输出解析 | 修改（+73 / −2） |
| `learning/contracts.ts` | `diagnosisSummaryFor`、`validateDiagnosis` | 修改（+55 / −1） |
| `learning/answer-service.ts` | 在既有评估 try 内派生诊断 | 修改（+23 / −1） |
| `learning/record-store.ts` | 读取校验、公共投影 | 修改（+31） |
| `server/routes/sessions.ts` | evaluate 响应增加兄弟字段 | 修改（+8） |
| `web/src/api/learning.ts` | 公共类型 | 修改（+23） |
| `web/src/stores/learning-store.ts` | `diagnosis` getter 与缓存绑定 | 修改（+24） |
| `web/src/react/pages/practice/PracticeDiagnosis.tsx` | 诊断块 | 新增（43 行） |
| `web/src/react/pages/PracticePage.tsx` | 渲染两个块 | 修改（+11 / −1） |
| `web/src/react/shell/shell.css` | 四个类，语义 token | 修改（+36） |
| `web/src/i18n/locales/{zh-CN,en}.json` | 标题与判定标签 | 修改（各 +10） |

## 2. 为什么这样拆分

1. **纯函数先行**（`diagnostic-plan` / `diagnostic-derive`）：判定规则可以脱离
   存储与网络穷举，决策表与互斥性证明都建立在这两个模块上。
2. **类型放 memory**：`learning/*` 已经依赖 `memory/learner/types.js`，反向放会
   形成循环；`storage` 仍然不依赖任何兄弟模块。
3. **生成侧只加一个可选字段**：`diagnostic_plan_proposal` 只对验证题开放，
   普通题的闭集 schema 不变。
4. **评分侧只加一个可选字段**：`diagnostic_observations` 只对带计划的题开放。
5. **持久化不新增写入路径**：诊断随 `completeEvaluation` 一起写入。
6. **展示是最小增量**：一个 43 行的组件 + 四个样式类 + 一组 i18n 键。

## 3. 与 R1 原型的对应

| R1 原型 | 生产实现 | 适配点 |
|---|---|---|
| `validatePlan` | `validateDiagnosticPlan` | 接受 `unknown`；错误改为 `errors: string[]`；常量集中 |
| `qualifyJudgments` | `qualifyDiagnosticJudgments` | 拒绝模型自填 `provenance`/`verdict`；引文用 `answer.includes` |
| `groupSatisfied` | `groupSatisfied`（模块内） | 只认 `provenance === "qualified"` |
| `derive` | `deriveDiagnosis` | 增加 `conflict_groups` / `material_conflict` |
| `verdictFromDerived` | `verdictFromBasis` | R3 条件增加 `!material_conflict` |
| — | `evaluateDiagnosis` | 生产入口：资格 + 推导 + 判定，返回可拒绝结果 |

原型位于 `docs/e5/E5.2-B2-A1-R1/prototype/`，是研究产物；生产实现不 import 它。

## 4. 未做的事

- 没有为诊断新增配置文件、注册表或 sidecar。
- 没有引入新的 Provider 调用、并发评分或投票。
- 没有改 `evidence-adapter.ts` / `state-engine.ts` / `repair-target.ts` /
  `misconception-identity.ts`。
- 没有实现 B3 的证据资格或状态推进。
- 没有新增诊断置信度数值。
