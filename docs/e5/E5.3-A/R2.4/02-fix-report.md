# E5.3-A-R2.4 修复报告（0.8.0-alpha.4）

## 1. 修复概览

| 项 | 结果 | 主要文件 |
| --- | --- | --- |
| P1 暗色代码可读性 | 已修复：双槽 Shiki 主题 + 应用主题解析 + 已渲染消息动态切换 + 高对比暗色主题 | `MarkdownRuntime.tsx`、`EnhancedCodeRenderer.tsx`、`app.css`、`CodeTheme.test.tsx` |
| P2 未配置模型 | 已修复：请求前预检（前端 + 后端 + pi-runner）、独立状态端点、错误分类、不产生虚假消息、草稿保留、设置入口、免重启恢复 | `shared/model-config.ts`、`shared/model-errors.ts`、`settings.ts`、`capability-policy.ts`、`chat.ts`、`pi-runner.ts`、`server.ts`、`client.ts`、`LearningWorkspace.tsx`、`chat-store.ts`、`CurrentModelCard.tsx` 等 |
| P3 课程编辑 | 已补齐：管理菜单“编辑课程” + 对话框 + 复用 PATCH + 全页面同步刷新 + 归档只读 | `EditCourseDialog.tsx`、`CourseDetailPage.tsx`、`courses-store.ts`、i18n |
| P4 启动性能 | 已优化并测量：T01–T13 分阶段计时；asar 归档 + 未配置跳过 Agent 预热；同条件对比 | `package.json`、`electron/main.js`、`electron/readiness.js`、`server.ts`、`web/src/main.tsx`、`TodayPage.tsx`、`preload.cjs` |
| P5 安装包结构 | 已调整：`asar=true` + 显式嵌套依赖条目 + native 解包 + afterPack/verify/depcheck/smoke 兼容 asar | `package.json`、`scripts/after-pack.cjs`、`scripts/desktop-*.mjs` |
| P6 知识点一致性 | 已调查并最小修复：上下文给稳定 ID、提示/工具要求复用、精确显示名别名解析；不合并/不迁移历史 | `course-learning-context.ts`、`system-prompt.ts`、`learner-tools.ts`、`concept-consistency.test.ts` |
| P8 版本与打包 | 版本统一为 `0.8.0-alpha.4`，生成并校验 Windows 安装包 | 见 `06-build-manifest.md` |

## 2. P1 修改详情

- `apps/learning-agent/web/src/react/MarkdownRuntime.tsx`：`SHIKI_THEMES` 由 `["github-light","github-light"]` 改为 `["github-light","github-dark-high-contrast"]`，并说明为何不使用对比度不足的 `github-dark` 注释色。
- `apps/learning-agent/web/src/react/markdown/EnhancedCodeRenderer.tsx`：
  - 新增 `splitThemeValue` / `tokenStyle(token, dark)` / `rootStyle(result, dark)`：从 Shiki 多主题结果中按当前应用主题选择前景/背景色；
  - `StableCodeBlockBody` 订阅 `themeStore.current`，主题切换触发重渲染（含历史消息），不再依赖 Tailwind `dark:` 的 `prefers-color-scheme` 媒体查询；
  - 保留复制、编辑副本、更多菜单（下载、换行、全屏）、行号、溢出检测与流式滚动。
- `apps/learning-agent/web/src/app.css`：为 Stock code renderer 增加限定在 `.inno-markdown [data-streamdown="code-block-body"]` 内、按 `:root[data-theme]` 选择每 token `--sdm-c`/`--shiki-dark` 的兜底规则；没有用单一全局颜色覆盖语法高亮。
- 行内代码继续使用既有 `--inno-text` / `--inno-surface-muted` token（浅/深对比度均高），测试确认不进入块级 token 渲染。
- 新增 `CodeTheme.test.tsx`（6 个测试，覆盖 A01–A07；A07 合并复制/下载断言）；真实 Chromium 截图与计算样式见 `assets/`。

## 3. P2 修改详情

### 后端
- 新增 `apps/learning-agent/src/shared/model-config.ts`：`MODEL_NOT_CONFIGURED_MESSAGE = "尚未配置 AI 模型，请先完成模型设置后再开始学习。"`；仅当 `providerId==="local"` 且 `modelId==="not-configured"` 且 baseUrl 归一化为 `http://127.0.0.1:9/v1` 时判为占位，不误伤本地 Ollama/vLLM、免密模型或自定义认证。
- 新增 `apps/learning-agent/src/shared/model-errors.ts`：`classifyModelError` 输出 `model_not_configured` / `invalid_api_key` / `network` / `timeout` / `rate_limit` / `model_unavailable` / `provider_error` / `unknown` 及固定中文文案与 HTTP 状态；不把原始异常文本、密钥、请求头或堆栈写入响应；`ModelNotConfiguredError` 可被路由识别。
- `server/routes/settings.ts`：`GET /api/settings/model-status` 返回独立配置状态；`configuredModels` / `availableModels` 过滤占位模型；`POST /api/settings/providers` / `POST /api/settings/model` 保存后仍走既有 `refreshConfiguredProviders` / `switchModel` 路径，无需重启。
- `server/capability-policy.ts`：允许 `GET /api/settings/model-status`（修复初次实现被误判 `externalResources` 403 的问题，回归测试已覆盖）。
- `server/routes/chat.ts`：`POST /api/chat` 与 `/api/chat/stream` 在写图片、附件、教学目标、stream turn 之前调用 `refuseUnconfiguredModel`，返回 409 `{error:"model_not_configured", code, message, action:"open_model_settings"}`；非流式 catch 与流式 onFinish 使用 `classifyModelError`，终止事件携带分类 code 与中文 message；保留 `stale_branch` 等既有语义。
- `agent/pi-runner.ts`：新增 `isModelConfigured()`、`assertModelConfigured()`；`runPrompt`、`runPromptStreaming`、`runPromptStreamingInSession` 在模型调用前拒绝未配置；`isCompletionModelReady()` 返回 false；`runSideChannelCompletion()` 返回 `{status:"not_ready", reason:"not_configured"}`，防止计划/出题/评分/标题生成触发占位请求。
- `server.ts`：bootstrap 在未配置模型时不后台预热 Agent；`requiresAgent` 对未配置的聊天请求跳过等待，直接由路由快速返回 409；聊天路由上下文注入 `getModelStatus`。
- `shared/model-completion.ts`：扩展 `not_ready.reason` 联合类型加入 `not_configured`。

### 前端
- `api/client.ts`：`apiFetch`、`streamSSE`、`streamSSEGet` 在非 2xx 时保留结构化 `data`（`code`/`message`/`action`），优先展示后端 `message`；修复 `streamSSE` 之前丢弃 `data` 导致无法识别 `model_not_configured` 的问题。
- `api/settings.ts`、`types/settings.ts`：新增 `getModelStatus()` 与 `ModelConfigStatus`，`ModelVerifyResult` 支持 `not_configured`。
- `react/LearningWorkspace.tsx`：
  - 已加载设置且当前模型不在可用列表时，调用后端状态确认后直接提示，不清空草稿、不调用 `chatStore.send`、不创建消息；
  - 若后端在发送时拒绝，`handleSendOutcome` 在 `terminalCode==="model_not_configured"` 时恢复草稿并显示提示；
  - 提示条包含“前往模型设置”按钮，导航到 `settings` 的 models 页签；配置生效后 `hasConfiguredModel` 变化自动清除提示，无需重启。
- `stores/chat-store.ts`：捕获 `ApiError(409, data.code==="model_not_configured")`：移除乐观用户消息、不生成助手消息/错误气泡、不进入恢复重连，保留 `streamingError` 与 `lastTerminalCode`。
- `react/settings/CurrentModelCard.tsx`：未配置模型时显示“尚未配置 AI 模型，请在下方添加模型服务。”；`not_ready/not_configured` 验证结果有对应中文提示。
- i18n：`learn.workspace.model.notConfigured` / `openSettings`、`settings.models.notConfiguredHint`、`settings.models.verify.notConfigured`（中/英）。
- 样式：`shell.css` 增加 `.mla-model-config-notice` 布局（复用既有 `.mla-composer-notice` token）。

## 4. P3 修改详情

- 新增 `apps/learning-agent/web/src/react/courses/EditCourseDialog.tsx`：
  - 复用共享 `Dialog/Input/Textarea/Field/Button`；打开时按当前课程重置；名称/描述自动回填；
  - 校验：空/纯空格、名称 ≤120 字符、描述 ≤4000 字符（与后端 `MAX_COURSE_TITLE` / `MAX_DESCRIPTION` 一致）；
  - `pending || submitting` 阻止重复提交；失败保持对话框与输入内容，展示本地化错误；取消不修改。
- `react/pages/CourseDetailPage.tsx`：管理菜单新增“编辑课程”（`Pencil` 图标），归档课程禁用；保存调用 `coursesStore.updateCourse(courseId, {title, description})`，只走既有 `PATCH /api/courses/:id`；成功后关闭对话框并显示刷新后的详情。
- `stores/courses-store.ts`：`updateCourse` 成功后刷新课程列表、当前课程详情、课程档案面板、daily 快照、`sessionsStore`，并更新缓存 `sessionContexts` 中该课程会话的 `context.course` 字段（标题/描述），不修改 `course_id`，不删除/重建任何关联记录。
- i18n：`course.edit.*`（中/英）。

## 5. P4/P5 修改详情

- `electron/main.js`：新增 `markStartup(phase, detail)` 脱敏计时（T01/T02/T03/T04/T11 + 接收渲染进程 T12/T13）；把 `INNO_DESKTOP_START_MS` 传给后端子进程；T07/T09/T10 由 readiness 阶段回调上报；后端启动失败日志只记录 reason/detail/code，不打印路径/令牌；`child.on("error")` 只记录错误码。
- `electron/readiness.js`：`probeOwnedBackend` 新增可选 `onStage("health"|"settings"|"courses")`，不改变判定逻辑；新增测试验证阶段顺序与 ready 结论不变。
- `apps/learning-agent/src/server.ts`：T05 模块加载完成、T06 开始监听、T08 bootstrap（config/learner/workspace 耗时明细）；未配置模型不预热 Agent。
- `web/src/main.tsx` / `TodayPage.tsx` / `i18n/index.ts` / `electron/preload.cjs`：T12 首屏绘制、T13 今日页首次数据就绪并交互，通过受限 IPC（只接受 T12/T13、仅主窗口）上报。
- `package.json`：`asar: true`、`asarUnpack: ["**/*.node"]`、`files` 增加嵌套 `pi-coding-agent/node_modules` 的 `{from,to,filter}` 条目；版本 `0.8.0-alpha.4`。
- `scripts/after-pack.cjs`：asar 模式下用 `@electron/asar` 校验嵌套 `highlight.js` 在 `app.asar` 内；非 asar 保留原复制恢复路径。
- `scripts/desktop-depcheck.mjs`：新增 `checkAsarDependencyClosure()`，从 `app.asar` 提取 importer + 嵌套 `highlight.js` + 根 `highlight.js/package.json` 到临时目录后复用真实 ESM 解析与合成高亮；CLI 自动识别 `resources/app` 或 `resources/app.asar`。
- `scripts/desktop-verify-win.mjs`：支持 asar 条目检查（运行文件、禁止内容、旧 EXE、密钥扫描），manifest 增加 `packaging: {asar, asarEntries, unpackedFiles}`；`scripts/desktop-smoke.mjs` 支持 asar 内后端 `/health` 契约读取。
- 未改动 `dist-electron` 的 Alpha.3 历史证据：原安装包、SHA256SUMS、build-manifest、blockmap、latest.yml 已归档到源码仓库外 `D:\wo\code\MLA-Build-alpha.3-6ae1597\alpha.3-artifacts\`，SHA256 仍为 `9c4cebf53ee41615cab6279b7a8fc71485afc4ac32c6a1feac3595d82046f9a3`。

## 6. P6 修改详情

- `agent/course-learning-context.ts`：任务知识点与 L1 状态/到期复习输出稳定 `concept_id`，追加“复用括号内 ID”指令。
- `agent/system-prompt.ts`、`memory/learner/learner-tools.ts`：系统提示与工具描述要求复用已有 `concept_id`；`record_learning_evidence` 对精确显示名别名做安全解析（仅唯一精确匹配，不做相似度合并）。

## 7. 新增/修改测试

新增测试文件 7 个（源码内）+ 扩展 2 个既有测试文件：

| 文件 | 覆盖 |
| --- | --- |
| `web/src/react/CodeTheme.test.tsx` | A01–A07（6 项） |
| `src/shared/model-config.test.ts` | 模型状态/错误分类（9 项） |
| `src/server.model-config.test.ts` | B01–B08 服务端集成（6 项） |
| `web/src/react/LearningWorkspace.model-config.test.tsx` | B01/B03/B07 前端（3 项） |
| `web/src/stores/chat-store.test.ts` | 新增 model_not_configured 场景（+1 项） |
| `web/src/react/pages/CourseDetailPage.edit.test.tsx` | C01–C08 前端（7 项） |
| `src/courses/course-edit-persistence.test.ts` | C08–C10 持久化/重启（1 项） |
| `src/memory/learner/concept-consistency.test.ts` | F01–F06 + 复现 + 历史不迁移（8 项） |
| `electron/depcheck.test.ts` | 新增 asar 正/反夹具（+2 项） |
| `electron/readiness.test.ts` | 新增分阶段回调（+1 项） |

**全量测试结果**：见 `03-regression-report.md`（最终全量结果与首次超时说明）。

**其他验证**：`npx tsc -p electron/tsconfig.json --noEmit`、后端/前端 `tsc --noEmit` 通过；`npm run build` 通过；`npm run desktop:dist:win` 与 `npm run desktop:verify:win` 通过。
