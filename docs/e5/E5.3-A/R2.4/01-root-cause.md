# E5.3-A-R2.4 根因分析（0.8.0-alpha.4）

基线：`v0.8.0-alpha.3` / `6ae15973c7b58ee479ca56bdeec94722d9ec353d`。本轮所有结论均来自源码、自动化测试、合成夹具与隔离环境中的实际进程测量；真实用户数据未被读取或修改，真实模型 API 调用次数为 0。

## P1 暗色主题代码标识符接近黑色

**现象**：`alpha3-dark-code-contrast.png` 中 Python 代码块的 `x`、`y` 等标识符几乎不可见，仅 `=`、数字等少数 token 可见。

**根因（已确认）**：

1. `apps/learning-agent/web/src/react/MarkdownRuntime.tsx` 把 Streamdown 的两个 Shiki 主题槽都固定为 `["github-light", "github-light"]`。Streamdown 以第一个槽作为浅色 token 颜色，第二个槽作为 `--shiki-dark*` 变量；两个槽相同意味着暗色模式只能拿到 `github-light` 的 `#24292E` 深色文字。
2. 暗色代码块背景来自 `--inno-content-surface`（`--inno-surface` 与 `--inno-surface-muted` 的混合，约 `#343434`，深色表面 `#303030`）。`#24292E` 在 `#303030` 上的对比度仅 **1.11:1**，在 `#343434` 上仅 **1.18:1**，远低于 4.5:1。
3. Streamdown 用 Tailwind `dark:` 类选择暗色 token，而当前构建的 Tailwind 把这些 `dark:` 工具类编译成 `@media (prefers-color-scheme: dark)`。应用主题由 `html[data-theme]` / `html.dark` 驱动，并不跟随操作系统；因此仅把第二个槽改成暗色主题仍会在“系统浅色 + 应用深色”或“系统深色 + 应用浅色”时选错调色板。
4. 评估 `github-dark` 时发现其注释色 `#6A737D` 在 `#303030` / `#343434` 上对比度只有 **2.74:1 / 2.59:1**，仍不满足 4.5:1 目标；因此暗色槽采用同一 GitHub 色系的 `github-dark-high-contrast`（注释 `#BDC4CC` 在 `#343434` 上 **7.07:1**，全部采样 token ≥ 5.87:1）。

**修复范围**：`MarkdownRuntime.tsx`（双槽主题改为 `github-light` / `github-dark-high-contrast`）、`EnhancedCodeRenderer.tsx`（订阅 `themeStore.current`，按应用主题直接解析 token 前景/背景色并渲染，不再依赖 `dark:` 媒体查询；主题切换时已有消息重新渲染）、`app.css`（为 Stock renderer 兜底，用 `:root[data-theme=...]` 限定在代码块内按每 token 的 `--sdm-c` / `--shiki-dark` 变量选择颜色，不强制统一颜色）。

**验证**：`CodeTheme.test.tsx` A01–A07（jsdom 真实 Streamdown/Shiki 渲染与对比度计算）+ 真实 Electron Chromium 视觉验证 `scripts/verify-code-visual.mjs`（输出 `assets/code-light.png`、`assets/code-dark.png`、`assets/code-light-after-switch.png`、`assets/code-visual-metrics.json`）。

## P2 未配置模型时等待约 18 秒后显示 Connection error.

**现象**：`alpha3-unconfigured-connection-error.png` 显示输入框模型为“未配置模型 local”，发送后长时间等待并出现 `Connection error.`。

**根因（已确认）**：

1. 首次启动配置 `electron/desktop-runtime.js: defaultFirstRunConfig()` 写入占位 provider：`local -> http://127.0.0.1:9/v1`（discard 端口），占位模型 `not-configured`，`apiKey: ""`。占位只是为了满足配置加载器“至少一个 provider/model”的约束。
2. 没有任何请求前检查：`POST /api/chat` 与 `/api/chat/stream` 直接把占位模型交给 pi-runner/PI SDK。pi-runner 在注册 provider 时把空 key 替换成 `"local"`，使凭据检查通过；随后 SDK 向 `127.0.0.1:9` 发起真实请求并按重试策略等待，最终把底层字符串 `Connection error.` 作为终止错误透传给前端（约 18 秒）。
3. `/api/settings` 的 `configuredModels`/`availableModels` 把占位模型当成普通模型返回，前端无法区分“已配置”和“占位”；也没有独立的配置状态端点。
4. `server.ts` 在 bootstrap 完成后无条件后台预热 Agent，即使模型未配置；聊天路由的 `requiresAgent` 也会等待 Agent 初始化，进一步放大未配置场景的等待。
5. 非流式聊天路由把原始 `err.message` 直接作为 HTTP 500 返回，流式路由把原始 `errorMessage` 透传，既不能区分未配置 / 密钥错误 / 网络 / 超时 / 频率限制 / 模型不可用 / 服务商错误，也可能泄露密钥或内部信息。

**修复范围**：新增 `shared/model-config.ts`（唯一判定占位与真实模型，保留合法本地/免密模型）与 `shared/model-errors.ts`（错误分类 + 固定中文文案，绝不回传原始错误）；`settings.ts` 增加 `GET /api/settings/model-status` 并从可选模型列表过滤占位；`capability-policy.ts` 放行新端点；`chat.ts` 在两个聊天入口写入前做 409 预检并分类错误；`pi-runner.ts` 在 prompt / side-channel 入口拒绝未配置调用并支持 `not_configured`；`server.ts` 未配置时跳过 Agent 预热与聊天前的 Agent 等待；前端 `client.ts` 保留结构化错误体，`LearningWorkspace.tsx` 在发送前本地预检并保留草稿、显示“前往模型设置”，`chat-store.ts` 在收到 409 时不生成虚假用户/助手消息，`CurrentModelCard.tsx` 显示未配置提示。

**验证**：`shared/model-config.test.ts`（9 项）、`server.model-config.test.ts`（6 项，含未配置 <1s 提示、0 次供应商请求、配置后免重启可用、401/429 分类不泄露）、`chat-store.test.ts`、`LearningWorkspace.model-config.test.tsx`（3 项）。

## P3 课程详情及菜单没有编辑入口

**现象**：课程详情页“课程管理”菜单只有归档/删除；无法修改课程名称和描述。

**根因（已确认）**：后端 `PATCH /api/courses/:courseId` 与 `CourseStore.updateCourse()`、前端 `api/courses.ts: updateCourse()`、`courses-store.ts: updateCourse()` 都已存在并被既有测试覆盖；缺失的只是 `CourseDetailPage.tsx` 的菜单入口与表单对话框。另外 store 的 `updateCourse()` 只刷新课程列表、详情和 daily，没有刷新会话列表、已缓存的会话→课程条以及课程档案面板，重命名后其他页面可能显示旧标题。

**修复范围**：新增 `react/courses/EditCourseDialog.tsx`（复用 `Dialog/Input/Textarea/Field/Button`，自动回填，空/纯空格/长度校验，保存中禁用防重复，失败保留输入）；`CourseDetailPage.tsx` 在管理菜单增加“编辑课程”（归档课程禁用），保存调用既有 `coursesStore.updateCourse`（PATCH，不删除重建、不修改 `course_id`）；`courses-store.ts` 同步刷新 `sessionsStore`、课程列表、详情、daily、课程档案和缓存 `sessionContexts`；中英文文案。

**验证**：`CourseDetailPage.edit.test.tsx`（7 项，C01–C08 前端）、`course-edit-persistence.test.ts`（真实 `CourseStore` + `LearningRecordStore` + PATCH/GET 路由，合成计划/阶段/任务/会话/题目/作答/证据，重启后校验 ID 与关联数据不变）。

## P4 首次启动约 43 秒

**现象**：真实用户首次启动约 43 秒；Alpha.3 报告中也记录过首次后端探测约 38 秒未就绪。

**根因（测量确认）**：

1. 在隔离环境用 Alpha.4 同源代码构建 `asar=false` 包测量：全新 profile 首次启动在 30s 窗口内只完成到 T07，其中 T05 后端静态模块加载耗时 **29,760ms**（冷文件扫描，与真实用户 43 秒现象一致）；同一 profile 的 3 次后续启动 T13 为 6,235 / 6,220 / 6,082ms（中位数 6,220ms），T05 中位数 5,432ms，占启动时间约 87%。最慢阶段是 T05 后端静态模块加载：`@earendil-works/pi-coding-agent` 约 4.1s、`@earendil-works/pi-ai/compat` 约 1.3s，CPU profile 显示主要耗时在 `open`、`internalModuleStat`、`getPackageScopeConfig`、`lstat` 等大量文件系统调用。
2. `asar=false` 使 `resources/app` 含 **18,377–18,538 个文件**（303 MB；Alpha.3 安装归档记录 18,451 个；本轮同源 `asar=false` 构建 18,538 个），其中 `@earendil-works` 9,314 个文件；大量小文件在 Windows 首次启动/Defender 扫描时进一步放大 T05，并直接导致 P5 的安装解压瓶颈。
3. 此外，未配置占位模型时 bootstrap 仍后台预热 Agent，浪费启动 CPU；本轮已改为未配置时跳过预热（配置模型后由正常路由按需初始化）。
4. 真实用户报告的 43 秒包含冷缓存/Windows Defender 首次扫描等因素，隔离环境无法完整复现；本轮以同条件 `asar=false` / `asar=true` 对比测量作为可复核证据。

**修复范围**：T01–T13 脱敏分阶段计时（`electron/main.js`、`electron/readiness.js`、`apps/learning-agent/src/server.ts`、`web/src/main.tsx`、`TodayPage.tsx`、`preload.cjs`、`i18n/index.ts`）；`package.json` 启用 `asar: true`（见 P5）；未配置模型跳过 Agent 预热。未通过放宽 PID/身份校验、删除 settings/courses 就绪检查、提前打开空窗口或把加载转移到首次发送消息来制造虚假提升（Agent 仍在首屏就绪前加载，只是从 18k 小文件改为单归档读取）。

**验证**：`scripts` 隔离测量（`--user-data-dir` 临时目录、随机端口、`--disable-gpu --in-process-gpu --disable-features=NetworkService` 仅用于无 GPU 测试会话），详见 `04-performance-report.md`。

## P5 安装慢、70% 停留 ≥80 秒

**现象**：Alpha.3 安装包 169.8 MiB，内嵌应用归档 18,451 个文件，`asar=false`，安装进度约 70% 停留 ≥80 秒。

**根因（已确认）**：`package.json` 的 `build.asar` 为 `false`，electron-builder 把约 1.8 万个 `node_modules` 小文件逐个放入 `resources/app`（Alpha.3 归档记录 18,451 个文件，本轮同源 `asar=false` 构建 18,538 个）；NSIS 在安装阶段需要逐个创建/解压这些文件（Windows 文件系统与安全扫描放大了小文件开销）。`node_modules` 中实际运行依赖占绝大部分体积（`@earendil-works` 85 MB、tesseract.js-core 44 MB、tree-sitter-bash 20 MB、@img/sharp 20 MB 等），不能简单裁剪；而 `afterPack` 仍依赖 `resources/app` 目录，直接切 `asar=true` 会使嵌套 `highlight.js` 校验/恢复路径失效。

**修复范围**：`package.json` 启用 `asar: true`、增加 `asarUnpack: ["**/*.node"]`（native 依赖由 electron-builder 智能解包，实测解包目录仅 103 个文件/52 MB），并把 `@earendil-works/pi-coding-agent/node_modules` 以显式 `files` `{from,to}` 条目写入归档（原型验证嵌套 `highlight.js@10.7.3` 405 个条目均在 `app.asar` 内）；`scripts/after-pack.cjs` 改为在 asar 模式下校验嵌套 highlight.js 存在；`scripts/desktop-depcheck.mjs` 支持从 `app.asar` 提取子集后做真实 ESM 解析与合成高亮；`scripts/desktop-verify-win.mjs` 与 `scripts/desktop-smoke.mjs` 支持 asar 读取与检查。保留 Alpha.3 已验证的“嵌套依赖必须存在”硬校验，不裁剪运行时依赖。

**验证**：同条件 `asar=false` 与 `asar=true` 包对比（T05 5.2s→2.1s，T13 6.1–6.5s→3.35–3.56s）；`electron/depcheck.test.ts` 新增 asar 正/反夹具；最终安装包文件数、体积、SHA256、依赖闭包见 `06-build-manifest.md`。真实安装耗时在当前禁止自动安装的边界下为 **NOT RUN**（缺少可安全隔离且可恢复的 Windows 安装环境），不能仅凭文件数宣称安装耗时实测结果。

## P6 学习档案出现“变量 6%”与“Python 变量 9%”

**现象**：学习档案同时出现“变量 6%（存在误区）”和“Python 变量 9%（学习中）”。

**调查结论（合成夹具 + 代码路径）**：两者是**两个不同的 `concept_id`**，不是同一 id 的两种展示名；属于 **B 类：同一课程、同一概念的重复身份**（由模型/自由文本用不同措辞新建了第二身份）。详见 `05-concept-consistency-report.md`。

**根因（已确认）**：

1. `learning/question-request.ts: deriveConceptId()` 是对归一化后的**精确字符串**做 sha256（可选拼接 `courseId`），不做同义词/别名解析；`"变量"` 与 `"Python 变量"` 必然得到不同 `concept_id`。
2. 教学/出题链路本身在计划任务与出题请求中传递的是计划生成的 `concept_id`（`concept_<hash>` + 标签“变量”），但 `agent/course-learning-context.ts` 注入模型的“任务知识点 / 本课程学习状态”只打印了显示名称，没有打印括号内的稳定 ID；模型工具 `record_learning_evidence` 却要求模型自行填写 `concept_id`（文档示例还是 `physics.force_decomposition` 这类自由文本）。于是自由提问/教学时模型很容易用显示名或新措辞（如 `Python 变量`）新建第二个知识点状态。
3. 学习证据本身按 `evidence.event_id` / `evidence_id` 去重，`state-engine.ts` 对同一概念重复 evidence id 跳过，未发现同一证据被重复计入两个知识点；误区和掌握度分别绑定在各自 `concept_id` 上，未发现跨概念迁移。
4. 历史数据没有自动合并或重写：本轮只修复身份传递（上下文显式给 ID + 系统提示/工具契约要求复用 + 工具对“精确显示名 == 已有唯一 concept_name”做安全别名解析），禁止按文本相似度合并，禁止修改真实用户档案。

**验证**：`memory/learner/concept-consistency.test.ts` 8 项（F01–F06 + 报告对复现 + 历史自由文本不迁移）。
