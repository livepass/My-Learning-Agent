# E5.2-B2-B1 界面投影

## 1. 原则

- 不新增顶层页面，不改导航；诊断出现在既有「练习与反馈」页的反馈区。
- 普通评分反馈与专项诊断是**两个独立的块**，各自有标题、语义与内容。
- 判定措辞全部由服务端提供（`learner_summary`），前端不生成、不改写。
- 遵循 `design.md`：复用共享组件与语义 token，不新增裸色值或一次性字号，
  light / dark 两套主题与 390px 移动端都验证。

## 2. 组件

`apps/learning-agent/web/src/react/pages/practice/PracticeDiagnosis.tsx`（43 行）：

- 标题：`practice.diagnosis.title`（「专项误区诊断」）；
- 徽标：`Badge`，语气按判定映射
  `correct_understanding→success`、`misconception_present→danger`、
  `partial_understanding→warning`、`insufficient_evidence→neutral`；
- 正文：服务端 `learner_summary`；
- 无诊断或 `not_assessed` 时返回 `null`。

样式在 `shell.css`：`.mla-practice-diagnosis` 等四个类，只用
`var(--inno-border)` / `var(--inno-surface)` / `var(--inno-text)` / `var(--inno-text-muted)`。

## 3. 判定展示表

| verdict | 徽标语气 | 文案（服务端） |
|---|---|---|
| `correct_understanding` | success | 支持正确理解 |
| `misconception_present` | danger | 仍体现目标误区 |
| `partial_understanding` | warning | 部分正确理解 |
| `insufficient_evidence` | neutral | 证据不足 |
| `not_assessed` | — | 不渲染 |

摘要句（`diagnosisSummaryFor`）：

- 正确理解：本次回答提供了支持正确理解的证据。
- 误区存在：本次回答仍体现目标误区。
- 部分理解：本次回答体现部分正确理解，但还不足以确认完整理解。
- 证据不足：当前回答不足以判断该误区是否得到纠正。

**禁止出现**的措辞（浏览器 W04 断言）：误区已永久消除 / 已完全掌握 / 长期修复完成 / 已修复。

## 4. 两个维度的分离

- 普通块 `.mla-practice-feedback`：得分 `N / 100`、评价维度（rubric 条目）、AI 反馈。
- 诊断块 `.mla-practice-diagnosis`：判定徽标 + 摘要，不含得分、不含 rubric。

浏览器 W12 断言：普通块含得分与「评价维度」，诊断块不含「得分」，
普通块不含「专项误区诊断」标题。

## 5. 泄露防护

浏览器 W02（作答前）与 W05（评分后）都断言页面 HTML 不含：
`diagnostic_plan`、`c_outer`、`c_inner`、`m_recursive`、`answer_sha256`、
`positive_sources`、`satisfied_groups`、`misconception_id`、参考答案原文。

## 6. 浏览器验证（W01–W14）

`assets/browser/browser-summary.json`，14/14 PASS，真实前后端 + 确定性 fixture Provider：

| 编号 | 场景 |
|---|---|
| W01 | 验证题展示冻结目标 |
| W02 | 作答前不泄露计划/指标/哈希/参考答案 |
| W03 | 作答评分后出现两个独立块 |
| W04 | 判定展示符合表格，无禁止措辞 |
| W05 | 评分后无内部身份泄露 |
| W06 | 记录后两块仍在 |
| W07 | 误区答案 → `misconception_present` |
| W08 | 普通题无诊断块 |
| W09 | 深色主题两块可读、无溢出 |
| W10 | 390px 两块都在视口内、无横向溢出 |
| W11 | 刷新后目标与诊断都在（服务端持久化） |
| W12 | 得分与诊断保持分离 |
| W13 | 评分失败保留作答、不显示诊断 |
| W14 | 全程无未捕获页面错误 |

截图：`01-diagnosis-correct-understanding.png`（正确理解）、
`02-diagnosis-misconception-present.png`（误区存在）、`03-ordinary-practice.png`、
`04-dark-theme.png`、`05-mobile-390.png`、`06-evaluation-failed.png`。
