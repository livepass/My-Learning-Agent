# 基线审计

## 1. 分支与提交

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` |
| 分支 | `feat/e52-b2-diagnostic-assessment` |
| 本轮父提交（B2-B2 最新审查提交） | `a4bcca556fec2ef31d5d0ba138efa79b78f93dbb` |
| 父提交 tree | `eca1cb36a8b87c62a35c4cb2439b1a026b014718` |
| B2-B2 已测源码 | `abc5249f0b8d90e76e5ff78629958fe66cecee58`（tree `dd1da56515a37c5ee31465f0eb01224d6c9a6892`） |
| 研究契约 | `deab34e47c9562058413dd8be03d76f2324b4507` |
| 远程 main | `4c21b7e4777951f46935b4df03ce8595f17102de` |

原始输出：`assets/git/baseline.txt`。执行前已 `git fetch`，远程分支与 main 与任务书一致。

## 2. 本轮改动范围

**生产代码：零改动。** `git status --porcelain -- apps/` 为空；`apps/learning-agent/src/`
下没有任何修改。

新增（全部在允许范围内）：

```
scripts/e52-b2b3-phase-zero.mts        阶段零 A/B：语义样例 + 双轨
scripts/e52-b2b3-phase-zero-http.mts   阶段零 C/D：真实权威误区 + 四状态
scripts/e52-b2b3-dataset.mts           48 条候选样本与标注表
scripts/e52-b2b3-experiment.mts        E0/E1/E2 实验适配器
scripts/e52-b2b3-metrics.mts           指标重算
docs/e5/E5.2-B2-B3/                    研究文档与证据
```

## 3. 复用的生产函数

| 函数 | 用途 |
|---|---|
| `buildScoringPrompt` / `parseAssessmentCandidate` | E0 与 E2 的 Prompt 与解析（同一份生产实现） |
| `validateAssessmentCandidate` | 普通评分由服务端重算 result/score |
| `assembleDiagnosticPlan` / `validateDiagnosticPlan` | 计划装配与结构验证 |
| `evaluateDiagnosis` | 引文资格 + S/R/P/C/U 推导 |
| `generateAndCommitQuestion` / `saveAnswer` / `evaluateAttempt` / `finalizeAttempt` | 阶段零的服务链路 |
| `resolveRepairTarget` / `resolveTrustedMisconceptionTarget` | 阶段零的真实权威目标 |

实验适配器只做三件事：构造输入、调用上面这些函数、记录输出。它没有被任何生产模块引用。

## 4. 未触碰

- 诊断推导规则、普通评分算法、B1 权威机制、画像状态机、正式证据资格：未改。
- 生产 Provider 调用次数：未改（实验适配器是独立脚本）。
- `main`、PR、自动合并：未动。
- 真实用户学习档案：未读写；阶段零使用独立临时目录，结束后按前缀检查再删除。

## 5. 与任务书基准的差异

无。父提交、远程 main、研究契约均与任务书一致；B2-B2 已测源码 `abc5249` 就是父提交的
祖先（父提交只在其上追加了文档）。
