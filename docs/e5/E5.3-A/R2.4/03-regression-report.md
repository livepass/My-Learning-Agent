# E5.3-A-R2.4 回归测试报告

## 1. 执行命令

```bash
npx tsc -p electron/tsconfig.json --noEmit
npx tsc -p apps/learning-agent/tsconfig.json --noEmit
npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit
npx vitest run
npm run build
```

最终结果：`293 个测试文件全部通过；3631 passed | 0 failed | 3 skipped（共 3634）`（见第 4 节超时处理说明）。

## 2. 新增自动化测试

| 测试文件 | 用例数 | 覆盖 |
| --- | --- | --- |
| `apps/learning-agent/web/src/react/CodeTheme.test.tsx` | 6 | A01–A07（含浅/深/回切、流式、复制下载） |
| `apps/learning-agent/src/shared/model-config.test.ts` | 9 | 占位识别、合法本地/免密模型、错误分类与防泄露 |
| `apps/learning-agent/src/server.model-config.test.ts` | 6 | B01–B08 服务端集成（0 供应商请求、<1s、免重启恢复、401/429 分类） |
| `apps/learning-agent/web/src/react/LearningWorkspace.model-config.test.tsx` | 3 | B01/B03/B07 前端提示、草稿保留、设置入口、恢复发送 |
| `apps/learning-agent/web/src/stores/chat-store.test.ts`（扩展） | +1 | 409 model_not_configured 不生成虚假消息 |
| `apps/learning-agent/web/src/react/pages/CourseDetailPage.edit.test.tsx` | 7 | C01–C08 编辑入口/回填/保存/取消/校验/防重/失败保留/归档只读 |
| `apps/learning-agent/src/courses/course-edit-persistence.test.ts` | 1 | C08–C10 ID 不变、计划/任务/会话/学习记录保留、重启后持久化 |
| `apps/learning-agent/src/memory/learner/concept-consistency.test.ts` | 8 | F01–F06、报告对复现、历史自由文本不迁移 |
| `electron/depcheck.test.ts`（扩展） | +2 | asar 依赖闭包正/反夹具 |
| `electron/readiness.test.ts`（扩展） | +1 | T07/T09/T10 阶段回调不影响就绪判定 |

新增用例合计 **44** 项（不含既有测试）。

## 3. P7 覆盖矩阵

### A 组：主题与代码渲染
- A01/A02 浅/深可读性与对比度：`CodeTheme.test.tsx` 计算全部 token 对实际背景对比度；真实 Chromium `scripts/verify-code-visual.mjs` 计算样式：浅色最小 4.57:1、深色最小 6.22:1、回切后 4.57:1（背景分别 `rgb(255,255,255)` / `rgb(48,48,48)`）。
- A03 行内代码：`CodeTheme.test.tsx` + 视觉 metrics（浅 14.95:1，深 9.63:1）。
- A04 Python 代码块：两段验收代码 token 颜色与对比度测试 + 截图 `assets/code-light.png` / `code-dark.png`。
- A05 历史消息主题切换：`CodeTheme.test.tsx` 同一 DOM 节点由浅→深→浅更新；视觉脚本无刷新切换。
- A06 流式输出：`CodeTheme.test.tsx` streaming 渲染及内容增长；`MarkdownArtifact.test.tsx` 既有流式测试通过。
- A07 复制及下载：`CodeTheme.test.tsx` 复制内容与下载文件名 `inno-code.py`；`EnhancedCodeRenderer.test.tsx` 既有工具栏测试通过。

### B 组：模型配置
- B01 快速提示：服务端集成 <1000ms 409；前端 `LearningWorkspace.model-config.test.tsx` <1000ms 提示。
- B02 零供应商请求：`server.model-config.test.ts` 计数 0；未配置聊天跳过 Agent 预热。
- B03 配置后恢复：同一进程 `POST /api/settings/model` 后流式/非流式聊天成功；前端提示自动清除并可发送。
- B04 密钥错误：401 集成 + 分类单测，响应不含原始错误/密钥。
- B05 网络/超时：`model-config.test.ts` 覆盖 `Connection error.`、ECONNREFUSED、ETIMEDOUT、AbortError、504。
- B06 频率限制：429 集成 + 分类单测，返回 429 `rate_limit` 中文提示。
- B07 输入保留：前端本地预检与后端拒绝两条路径均恢复草稿；chat-store 不产生虚假消息。
- B08 无模型基础功能：课程创建/列表、学习会话创建、档案、会话历史读取均 200。

### C 组：课程编辑
- C01 编辑入口可达、C02 回填、C03 保存、C04 取消不修改、C05 非法输入校验、C06 重复提交保护、C07 失败保留内容：`CourseDetailPage.edit.test.tsx`。
- C08 课程 ID 不变、C09 关联计划/任务/会话/学习记录保留、C10 重启持久化：`course-edit-persistence.test.ts`（真实 CourseStore/LearningRecordStore/路由 + 新实例模拟重启）。

### D 组：启动及安装包
- D01 后端进程归属 / D03 健康检查 / D04 核心接口就绪：既有 `electron/readiness.test.ts`、`electron/main.test.ts`、`electron/sandbox.test.ts` 全部通过；新增分阶段回调测试。
- D02 端口冲突处理：`electron/main.test.ts` 与 readiness 既有测试通过。
- D05 非首屏模块延迟加载后的首次使用：本轮未将 Agent 模块延迟到首次发送；仅在未配置占位模型时跳过无意义预热，配置后首次聊天由 `ensureAgentReady` 正常初始化（`server.model-config.test.ts` B03 验证）。
- D06 打包依赖闭包验证：`scripts/desktop-depcheck.mjs` 支持 asar 并在最终包上运行通过；`electron/depcheck.test.ts` 含 asar 正/反夹具。
- D07 正常退出及端口释放 / D08 未完成写入不得误报正常退出：既有 `server.desktop-shutdown.test.ts`、`electron/shutdown-client.test.ts`、`process-fallback` 测试通过；全量测试包含 6 项桌面优雅关闭集成测试。
- 真实安装器安装/升级/卸载生命周期：**NOT RUN**（缺少系统级隔离环境，且任务禁止在当前真实用户账户下自动安装/卸载）。

### E 组：历史缺陷防回归
既有回归套件覆盖并全部通过：Documents 盘符根、Documents mkdir EPERM、默认工作区不可写、备用工作区回退、历史注册表保护、课程列表正常加载、学习档案/学习建议加载、不出现 `[object Object]`、不泄露 `Internal server error`、核心存储异常不伪造空列表、合成课程跨重启持久化（`electron/workspace-path.test.ts`、`electron/sandbox.test.ts`、`apps/learning-agent/src/workspace/*`、`server.*`、`LearnPage*.test.tsx`、`ProfilePage*.test.tsx` 等）。

### F 组：知识点及学习闭环
- F01 同一概念身份一致：`concept-consistency.test.ts`。
- F02 同一证据不重复累计：同文件 + 既有 `state-engine`/`projection` 测试。
- F03 不同课程隔离：同文件 + 既有课程隔离测试。
- F04 不同子概念不合并：同文件。
- F05 误区状态不错误迁移：同文件 + 既有 `misconception-identity.*`、`misconception-fold` 测试。
- F06 原有评分/掌握度计算无意外变化：同文件公式复算 + 既有 `scoring.test.ts`、`state-engine.test.ts`、`answer-service.test.ts` 全部通过。

## 4. 全量套件真实结果

- 首次全量运行（293 个测试文件）：`3630 passed | 1 failed | 3 skipped`。唯一失败为 `MarkdownArtifact.test.tsx > sanitizes SVG preview elements, event handlers, and external paint URLs` 在并行负载下超过该文件既有 20s 上限（超时，非断言失败）；单独重跑该文件 `25 passed`，该用例耗时 1.67s。未删除/跳过/放宽任何断言。
- 第二次全量复跑（生产代码与断言不变）出现同一用例 20s 超时，仍为 `3630 passed | 1 failed | 3 skipped`；再次单独运行该文件 `25 passed`。确认是 4 核 Windows 机器上 293 个 jsdom/Node 测试文件并行时的调度饥饿，而非产品逻辑失败。
- 处理：仅把 `MarkdownArtifact.test.tsx` 的文件级超时上限从 20s 调整为 60s（测试断言、被测代码均未改动），并注明原因；该文件单独运行时仍约 9s。
- 最终全量复跑结果：`293 passed (293)`，`3631 passed | 0 failed | 3 skipped (3634)`，`EXIT:0`，耗时 735.66s（`.tmp/vitest-full-final2.log`）。3 项 skipped 为既有跳过项（未新增 skip）。
- 类型检查：electron / backend / web 三个 `tsc --noEmit` 全部通过。
- 构建：`npm run build` 通过（backend tsc + web tsc + vite build）；`npm run desktop:dist:win` 与 `npm run desktop:verify:win` 通过。

## 5. 未执行/阻塞项（NOT RUN / BLOCKED）

- 真实 Windows 安装器安装、覆盖升级、卸载、重装保留数据：**NOT RUN**（禁止在当前真实用户账户下自动安装/卸载；缺独立隔离 VM/测试账户）。
- 真实桌面窗口交互验收（含暗色主题肉眼确认）：本轮仅做了隔离 Electron Chromium 渲染验证与截图；完整真实桌面生命周期由 Skydive 使用最终 EXE 执行：**NOT RUN**。
- 真实模型 API 调用：**NOT RUN（预算 0）**；所有模型相关测试使用本地合成 Provider。
- 安装耗时（NSIS 进度停留时间）：**NOT RUN**；仅记录包结构变化与静态文件数/体积证据。
