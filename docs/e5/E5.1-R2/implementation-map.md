# E5.1-R2 实现映射表

基准：`ef319ec0d6564dff50350bfb8b6ba4f5df8a5f0e`（R1 HEAD）
分类：**生产** = 运行时代码；**测试** = 测试代码；**文档/资产** = 交付材料。

## 1. 生产代码

| 文件 | 修改内容 | 对应问题 | 对应测试 |
|---|---|---|---|
| `apps/learning-agent/web/src/stores/chat-store.ts` | `send()` 返回 `ChatSendOutcome`；`lastSendResult`；`outcomeOf(owner)` 按本次 owner 计算 `completed/error/aborted/skipped/superseded` | F-07 / R2-301–R2-309 | `chat-store.test.ts`、`LearnPage.action-intent.test.tsx` |
| `apps/learning-agent/web/src/stores/learn-workbench-store.ts` | 新增只读 `epoch` getter（复用既有 `_epoch`） | F-06 / R2-207 | `LearnPage.action-intent.test.tsx` R2-202/R2-207 |
| `apps/learning-agent/web/src/react/pages/LearnPage.tsx` | send 前记录 epoch；返回后检查 token / epoch / `isCurrent` / `completed` / sessionId；失败恢复欢迎卡片与行动地址；移除 URL 对验证入口的重建 | F-06 / F-07 / R2-310 / R2-311 / R2-313 | `LearnPage.action-intent.test.tsx`（16 例）、浏览器 BR205–BR212、BR211、B18-refresh |
| `apps/learning-agent/web/src/react/pages/PracticePage.tsx` | `ActionSessionLaunch` 快照；复习使用 `reviewIntentRef` + `reviewLaunchTicketRef`；`sessionLaunchRef` 防双击；卸载失效复习启动令牌；创建后逐 await 检查身份/会话 | F-05 / R2-101–R2-110 | `PracticePage.action-intent.test.tsx`（18 例）、浏览器 BR201–BR204 |
| `apps/learning-agent/src/server/routes/sessions.ts` | 推荐声明 + 推荐指定题型时，缺失 `kind` 返回 409 `learning_action_kind_required`；错题型仍 409 `learning_action_kind_mismatch` | F-08 / R2-403 / R2-404 | `server.e51-r1-action-gate.test.ts` R2-403 / R2-405 |
| `apps/learning-agent/web/src/i18n/locales/zh-CN.json` | 新增 `actionIntent.teachingIncomplete` | F-07 / R2-302 | 组件测试 + 浏览器 BR208 |
| `apps/learning-agent/web/src/i18n/locales/en.json` | 同上英文 | F-07 | 现有 i18n 回归 |

## 2. 测试代码

| 文件 | 修改内容 | 对应问题 | 覆盖场景 |
|---|---|---|---|
| `web/src/react/pages/PracticePage.action-intent.test.tsx` | 新增 6 例：R2-101 创建会话、R2-103 离开页面、R2-104 切换知识点、R2-105 切换会话、R2-106 创建失败可重试、R2-107 双击一次 | F-05 | R2-101、R2-103–R2-107 |
| `web/src/react/pages/LearnPage.action-intent.test.tsx` | 新增 6 例：R2-202/R2-207 切课返回、R2-302 失败无入口且可重试、R2-311 URL 伪造、R2-203 切会话、R2-304/R2-305 取消终态、R2-309 另一会话成功；加 navigation partial mock | F-06 / F-07 | R2-201–R2-209、R2-301–R2-309、R2-311 |
| `src/server.e51-r1-action-gate.test.ts` | 新增 R2-403（缺省 kind 拒绝、无模型调用）、R2-405（普通练习可省略 kind） | F-08 | R2-403、R2-405 |
| `web/src/react/LearningWorkspace.e1.test.tsx` | 适配 `send` 新返回类型 | 类型兼容 | — |
| `web/src/react/LearningWorkspace.test.tsx` | 同上 | 类型兼容 | — |
| `web/src/react/pages/LearnPage.course-bar.test.tsx` | 同上 | 类型兼容 | — |
| `web/src/react/pages/LearnPage.welcome.test.tsx` | 同上 | 类型兼容 | — |
| `web/src/react/pages/LearnPage.workbench.test.tsx` | 同上 | 类型兼容 | — |

## 3. 文档与资产

| 文件 | 内容 | 对应门禁 |
|---|---|---|
| `docs/e5/E5.1-R2/source-audit.md` | 基准、F-05–F-08 审查与复现、排除风险、修改范围、名称契约 | M01 / M02–M05 |
| `docs/e5/E5.1-R2/implementation.md` | 四类修复设计、失败重试、刷新降级、历史兼容、未采用方案 | M02–M09 |
| `docs/e5/E5.1-R2/implementation-map.md` | 本表 | M18 |
| `docs/e5/E5.1-R2/acceptance.md` | 专项矩阵、R1 门禁更新、测试/构建/浏览器、已知限制、最终状态 | M01–M18 |
| `docs/e5/E5.1-R2/browser-validation.md` | BR201–BR212、R1 遗留、注入方式、证据、未执行项 | M11–M13 / M18 |
| `docs/e5/E5.1-R2/assets/browser/run.mjs` | 可复现浏览器脚本 | M18 |
| `docs/e5/E5.1-R2/assets/browser/README.md` | 环境、依赖、运行、Provider 行为、清理 | M18 |
| `docs/e5/E5.1-R2/assets/{baseline,reproduction,targeted-tests,full-suite,build,browser,http,state-before-after}/` | 证据 | M18 |
| `docs/e5/E5.1-R1/acceptance.md` | 追加 R2 状态说明（不改历史结论） | M18 |

## 4. 未修改（冻结边界）

推荐算法与优先级、L1 公式、状态阈值、稳定性/可提取性、正式复习资格、证据权重、B2 状态机、评分语义、画像投影、课程生命周期、学习计划算法、E4.9i 档案、全局 AppShell、目标编辑保护、用户真实数据与模型配置。
