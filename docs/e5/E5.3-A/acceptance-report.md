# E5.3-A-R2 / R2.1 验收报告（关闭授权、退出真实性、搜索窗口、隔离与两个 P0 补丁）

## 结论：**PARTIAL**

> [R2.3（0.8.0-alpha.3）修复与验证记录](./R2.3/acceptance-report.md) 补充了旧版工作区回退冲突和学习输入区错误提示的复核。下文中的 R2.2 结果仅代表当时覆盖的场景。独立 Windows 生命周期仍待验证。

工程侧在本轮全部通过：类型检查（后端 / 前端 / Electron checkJs）、Electron 127 例（0 跳过）、全量 3518 例（3 例为环境预存跳过）、生产构建、修正后的依赖闭包（23/23 + 6 例负向夹具）、NSIS 安装包重新生成与结构校验。

**真实安装、启动、退出、卸载、重装与学习数据持久化一项都没有执行**（**NOT RUN**）：当前账户被明确禁止实际启动、安装、卸载或重装桌面程序，直到具备另行授权的独立 Windows VM / 测试账户。

不得把本报告读成 PASS。历史用户数据是否曾受损：**UNKNOWN**。真实模型 / API 调用：**0**。E5.3-B：**NOT STARTED**。

> **R2.2（0.8.0-alpha.2）更新**：真实安装运行发现默认工作区（Documents 为盘符根时 `mkdir` EPERM）击穿 bootstrap 导致核心接口 500、以及前端 `[object Object]` / `Internal server error` 文案问题，已在 R2.2 修复并生成 `0.8.0-alpha.2` 安装包（SHA256 `f4fb44a69b820d5d5c598fa7bd21caeb8705d51e5c040c755ffca884d68971fd`，177,839,679 字节）。详见 [R2.2/acceptance-report.md](./R2.2/acceptance-report.md)、[R2.2/root-cause.md](./R2.2/root-cause.md)、[R2.2/regression-report.md](./R2.2/regression-report.md)、[R2.2/build-manifest.md](./R2.2/build-manifest.md)。本文件以下 R2/R2.1 记录保留为历史。

---

## 1. 基线

| 项 | 值 |
| --- | --- |
| 分支 | `feat/e53-a-windows-desktop-alpha` |
| 起点 HEAD | `90f76cf`（R2 收尾文档） |
| R2 提交 | `9c48993` fix、`9275261` test、`90f76cf` docs |
| R2.1 提交 | `8e40450` fix(desktop)、`c6aa956` test(desktop)、本轮 docs(desktop)（见 `git log`） |
| 版本 | 0.8.0-alpha.1（最终目标 v0.8.0-beta.1，本轮不升级） |
| 真实模型调用 | **0** |

## 2. 本轮针对 Codex 独立复核四项真实缺陷的修复

### 2.1 P0-01 关闭授权（`server.ts`、`main.js`）

- 根因：`/health` 与 `/api/health` 返回的 `runtime_token` 同时就是 `POST /api/desktop/shutdown` 的授权凭据，公开健康接口泄露了特权凭据。
- 修复：身份确认与关闭权限分离，两个**每代独立**的随机凭据，仅父进程与它 spawn 的子进程持有（通过子进程私有环境传递）：
  - `INNO_RUNTIME_TOKEN`（身份证明）：由 `/health` 回显（连同 `pid`），仅用于父进程证明监听者是自己 spawn 的子进程，**不授权任何操作**；
  - `INNO_SHUTDOWN_TOKEN`（关闭凭据）：`POST /api/desktop/shutdown` 以 `x-inno-shutdown-token` 提交，**从不出现在健康响应、日志、URL、renderer、preload、持久化、诊断或报告中**。
- 每次 `startServer` 生成新的一代凭据并绑定到子进程对象（WeakMap），旧代次凭据在新子进程上被拒绝；主进程不再把 token 写进自身 `process.env`。
- 关闭路由仅在显式桌面模式（`INNO_DESKTOP=1` 且存在关闭凭据）启用；CLI / Web 部署该路径 404 且 `/health` 不含 `runtime_token`。仍只监听 `127.0.0.1`。
- 若保留 HTTP 的边界校验：`Host` 必须等于 `127.0.0.1:<监听端口>`；拒绝任何 `Origin`（浏览器必带，父进程的 `node:http` 关闭客户端不带；R2 时主进程用全局 `fetch` 导致被自身拒绝，已在 R2.1 修正，见 §2.5）；拒绝 `Sec-Fetch-Site` / `Sec-Fetch-Mode`；对端地址必须是回环。预探测 `/health` 与关闭 POST 使用同一 base 地址与端口。重复的合法请求幂等（只触发一次关闭，仍返回 202）。
- `server.desktop-shutdown.test.ts` 修正了不正确断言并重写：健康响应不含关闭凭据、无凭据 / 错误 / 身份 token / 旧代次凭据均 404 且进程存活、Host/Origin/Sec-Fetch 越界拒绝、非桌面 / 无凭据部署不可用、合法父进程请求 202 → 退出码 0 → 端口释放、退出后重复请求不再产生效果、保存的合成课程在退出后可从磁盘重新读取一致。子进程环境为最小白名单（不继承完整 `process.env`），使用随机空闲端口与临时 home，不连接任何已有应用服务。

### 2.2 P0-02 退出真实性（`process-fallback.ts`、`file-store.ts`、`server.ts`、`readiness.js`、`main.js`）

- 根因：优雅关闭内部超时仍 `exit(0)`；主进程以 `exitCode===0 && signalCode===null && 端口释放` 判 clean，存在假阳性；没有等待进行中的异步持久化写入。
- 修复：
  - `SHUTDOWN_EXIT_CODES`：`clean=0`、`timeout=70`、`connectionsForceClosed=71`、`closeFailed=72`、`drainFailed=73`、`cleanupFailed=74`、`duplicateSignal=75`。内部超时、被迫切断残留连接、close 抛错/回调报错、同步清理抛错、异步写入未排空、重复信号**一律非 0**，不再冒充成功。
  - `file-store.ts` 对全部异步变更操作（`writeFileDurable`/`writeJsonDurable`/`writeJsonlDurable`/`appendJsonlDurable`/`writeTextAsync`/`writeBinaryAsync`/`createFileExclusive`/`renameFile`/`removeFile`）登记进行中 promise；`drainPendingAsyncWrites(timeoutMs)` 有界等待全部 settle，超时返回 `{ok:false, remaining}`。同步写返回即持久，不重复包装；各存储（CourseStore、LearningRecordStore、SessionMetaStore、L2 manifest）仍由各自唯一所有者写入，只共享这一 IO 层的追踪。L3 使用 `node:sqlite` 同步写入，无需追踪。
  - `server.ts` 在 `exit(code)` 中同时设置 `process.exitCode = code`，保证事件循环自然退出时不会把非 0 码变成 0；桌面模式下内部超时（3 s）与排空超时（2 s）都低于父进程宽限（4 s）。
  - `main.js` 用 `classifyBackendShutdown` 分类子进程退出：只有退出码 0、无信号、端口已释放才是 `clean`；后端自报的失败分别记为 `shutdown-timeout` / `connections-force-closed` / `close-failed` / `drain-failed` / `cleanup-failed` / `duplicate-signal` / `exited-abnormal` / `port-still-listening`；父进程宽限超时后升级强杀记为 `force-killed`，**即使子进程随后以 0 退出也不是 clean**；无法证明归属为 `ownership-unknown`。
  - `restartServer` 仅在确认旧子进程已退出时才启动新后端；`kill-failed` / `stop-error` 时中止重启并提示，不启动第二个后端访问同一数据目录；`startServer` 在旧子进程仍存活时拒绝启动。
  - 重复 / 并发 `before-quit` 共享一次停止尝试；重复信号有独立非 0 退出码。
  - 正常退出目标 <10 秒（不计强杀 / 看门狗）；真实 3 次 <10 s 退出仍为 **NOT RUN**。

### 2.3 P1-01 搜索窗口（`main.js`）

- `openSearchWindow`、`inno-open-search-window`、`inno-search-open-result` 统一复用 `isBackendReadyNow()` 就绪门禁；未就绪、退出、重启、归属无效时不创建、不恢复、不聚焦旧服务窗口（`showMainWindow` 同样只显示加载窗口）。
- 搜索窗口记录所属代次 `searchWindowGeneration`；代次变化（重启 / 退出 / 意外退出 / 退出应用）时关闭旧搜索窗口并清除待发送导航；旧代次搜索窗口的结果被丢弃；新窗口在 `loadURL` 前再次同步核对代次、子进程引用、端口。
- `restartServer` 检查停止结果（见 2.2）；意外退出事件同时失效 readiness、关闭该代次搜索窗口并清空待发送导航。

### 2.4 P1-02 隔离（`sandbox.js`、`main.js`、`desktop-smoke.mjs`、测试）

- 保留现有沙箱与 dry-run；派生布局补充后端真实数据子目录 `data/learner`、`data/l2`、`data/l3`，以及主进程写入的关键文件 `config/config.json`、`ui-state.json`（文件存在时必须是真实普通文件，不得是链接/重解析点；不存在时最近已存在祖先必须是根内真实目录）。
- `applySandboxEnvironment` 在沙箱运行时把**主进程自身**环境替换为白名单（删除操作员凭据 / 代理 / 路径变量），后端子进程使用同一白名单；辅助子进程继承该白名单环境。
- `desktop-smoke.mjs` 与主进程使用同一组禁止根类别：真实 profile（`homedir()`）、源码检出、安装目录（打包 exe 所在目录）；dry-run 打印全部派生路径（含 learner/l2/l3/configFile/uiState），不创建进程、不创建文件。
- `sandbox.test.ts` 去掉 `expect(true).toBe(true)` 与 `if (!linked) return` 的静默通过：目录 junction 真实创建成功后**必须**被拒绝（创建成功但未拒绝 = FAIL）；环境不允许创建时使用 `ctx.skip(原因)` 明确 SKIP。本轮实际结果：Windows 下目录 junction 创建成功，4 个链接相关用例**全部真实执行并断言通过，SKIP 0**。
- `server.desktop-shutdown.test.ts` 改为最小白名单环境，不继承完整 `process.env`。

### 2.5 R2.1 两个已复现 P0 补丁（Codex 独立复核 `90f76cf` 后）

**P0-01 关闭请求协议一致性（`electron/shutdown-client.js`、`main.js`）**

- 原始复现（纯内存 / 合成服务，未联网）：Node 24.14.0 + Undici 7.21.0 下，全局 `fetch` 对 `GET http://127.0.0.1:<port>/health` 自动附加 `sec-fetch-mode: cors`（合成 `node:http` 服务器记录的请求头为 `{host, connection, accept, accept-language, sec-fetch-mode: cors, user-agent: node, accept-encoding}`）。而后端 `POST /api/desktop/shutdown` 路由拒绝 `Sec-Fetch-Site` / `Sec-Fetch-Mode`（返回 404）。旧主进程用全局 `fetch` 发关闭请求，生产环境会被自己的路由拒绝并落入强杀路径；原集成测试用原生 `node:http`、Electron mock 用 `fetch` 桩，均未暴露该不一致。
- 修复：提取最小生产关闭客户端 `electron/shutdown-client.js`（纯 ESM，含 `shutdown-client.d.ts` 类型声明），主进程 `askBackendToShutDown` 与集成测试 `server.desktop-shutdown.test.ts` **调用同一个模块**：
  - 使用 `node:http`，只连接 `127.0.0.1` 与调用方确认的监听端口（不接受任意 URL 字符串），每次新建非 keep-alive 连接；
  - 不跟随重定向（`node:http` 不跟随；3xx 一律失败）；不读取代理环境变量、不继承代理/URL 认证；不发送 `Origin` / `Sec-Fetch-*` / 浏览器式 `Accept`/`User-Agent`；
  - 私有关闭凭据只放在 `x-inno-shutdown-token` 请求头，不进 URL、不进日志；
  - 发送前两次调用 `isStillCurrent`（`/health` 前与特权 POST 前）：核对当前子进程引用、PID、端口、凭据代次（WeakMap 同一凭据对象）与存活状态；目标身份变化时不发送特权请求；
  - 协议：`GET /health` 必须 200 JSON 且 `pid`、`runtime_token` 匹配；`POST /api/desktop/shutdown` 必须恰好 202 且确认体为 `{ok:true, shuttingDown:true}`；其他状态码 / 3xx / 未确认 / 超时 / 连接失败 / 响应过大均为失败。
  - 失败映射：身份 / 可达性 / 目标变化失败 → `ownership-unknown`；已证明归属但子进程未接受/未确认关闭请求 → 新增 `shutdown-not-accepted`（均非 clean，随后才升级到对自有子进程句柄的强制终止）。
- 集成证据：真实后端（`tsx` 运行 `server.ts`，合成临时 home、最小白名单环境、随机空闲端口）接受生产客户端请求 → 202 → 退出码 0 → 端口释放；错误凭据 / 身份 token / 旧代次 / 浏览器头（Host、Origin、Sec-Fetch-*）仍被拒绝；生产客户端不携带被拒绝的浏览器头；主进程模拟测试断言 normal shutdown 不 `child.kill`，客户端失败/请求被拒不 clean。

**P0-02 异步写入失败判定（`file-store.ts`、`process-fallback.ts`）**

- 原始复现（当前真实函数，纯内存）：`trackPendingAsyncWrite(Promise.reject(...))` 后在 resolve/reject 均从 pending 集合移除，`drainPendingAsyncWrites` 只看集合为空 → 返回 `{ok:true, remaining:0}`，失败的持久化写入被误判为干净退出。
- 修复：`trackPendingAsyncWrite` 同时观察成功/失败（不产生未处理拒绝；返回原 promise，调用方仍收到拒绝）；失败计数按排空窗口归属：排空开始后发生的拒绝（包括排空快照后新增的写入）使本次排空 `ok:false`，`drainPendingAsyncWrites` 返回 `{ok, remaining, failures, timedOut}`；排空开始前已被调用方处理的历史失败不永久污染后续退出；排空截止定时器保持引用，避免事件循环提前退出 0；`process-fallback` 的强制退出定时器在关闭期间保持引用，关闭结论确定前进程不会以默认 0 自然退出。
- 失败即非零退出：排空失败 / 超时 / 拒绝在 `createGracefulShutdownHandler` 中映射为 `drain-failed`（73）或 `timeout`（70）；主进程 `classifyBackendShutdown` 即使端口已释放也判非 clean。
- 关键异步路径核对：课程（`writeJsonDurable`）、学习记录（`writeJsonDurable`/`removeFile`）、会话 meta（`writeJsonDurable`）、L2（`writeTextAsync`/`writeBinaryAsync`/`writeJsonDurable`）、L1 账本（`writeFileDurable`/`appendJsonlDurable`/`renameFile`）全部经过被追踪的 file-store 异步写；L3 为 `node:sqlite` 同步写；无绕过 file-store 的异步数据写入（仅测试 fixture 使用直接 `writeFile`），未做额外补丁。
- 测试：排空期间拒绝、多笔一失败、排空快照后新写失败、全完成成功、超时只结算一次、历史失败不污染、真实写入失败 + 恢复重试、真实 `CourseStore` 写入未完成时触发排空并成功回读；`process-fallback` 中 `remaining:0, failures>0` 判 `drain-failed`；`bootstrap` 中退出码 73 等非 0 码不 clean。

### 2.6 工程验证与产物

- 定向回归 → `checkJs` / 前后端 tsc → `npm run build` → 一次全量回归（见 engineering-validation.md）。
- R2.1 源码 / 测试提交后（`c6aa956`）从现有依赖与正常授权范围重新构建 NSIS；上一候选 `40232daa` 已归档 `dist-electron/history/0.8.0-alpha.1-40232daa/`（更早的 `462b766c` 等均保留）；P6 依赖闭包保持已验证结论（23/23 解析到嵌套 `highlight.js@10.7.3`，6 例夹具通过），未升级依赖。

## 3. 新候选产物

| 项 | 值 |
| --- | --- |
| 文件 | `dist-electron/My-Learning-Agent-Setup-0.8.0-alpha.1-x64.exe` |
| 绝对路径 | `D:\wo\code\My-Learning-Agent\dist-electron\My-Learning-Agent-Setup-0.8.0-alpha.1-x64.exe` |
| 字节 | **177,828,984**（169.6 MB） |
| SHA256 | **`3a86fb76cf80a4fc336dcf1ad3a19c7a9eaf8bfb05f81cd1e5c3b72a125abdf1`** |
| 签名 | `NotSigned`（无证书，不伪造） |
| 构建来源提交 | `c6aa95678a6e8feb77bbec3a72ea081c1b6f8288`（`test(desktop)`，含 `8e40450` 源码） |
| 构建前工作区 | 已跟踪文件无差异；仅未跟踪 `.tmp_maas/`、`.tmp_repro/`（不打包） |
| 构建开始 / 结束（UTC） | 2026-12-25T00:24:27Z / 2026-12-25T00:30:22Z |
| 安装包 mtime（UTC） | 2026-12-25T00:30:20.901Z |
| 校验时间（UTC） | 2026-12-25T00:30:30.929Z |
| 校验时 Git 状态（manifest） | `gitCommitAtVerification=c6aa956…`、`workingTreeDirtyAtVerification=true`（因未跟踪 `.tmp_*`；manifest 字段明确是校验时状态） |
| Node / npm / Electron / electron-builder | 24.14.0 / 11.9.0 / 42.3.0 / 26.8.1 |
| lockfile SHA256 | `456ddbf0d2f93d4d2bc442c624832ec295546e2a3389cff673f93c1eb292425b` |

包内关键文件与源码 / 构建产物 SHA256 一致：`electron/main.js` `de8a1a48…`、`electron/shutdown-client.js` `ab96ab81…`（`shutdown-client.d.ts` 未打包，运行时不需要）、`electron/sandbox.js` `1a9a0ffb…`、`electron/readiness.js` `3926a6ea…`、`electron/desktop-runtime.js` `1f853b25…`、`apps/learning-agent/dist/server.js` `3e7a84e8…`、`dist/utils/process-fallback.js` `7d4db362…`、`dist/storage/file-store.js` `7ac83f60…`、`web/dist/index.html` `9dc3a4ca…`。包内 `main.js` 已引用 `shutdown-client`；无 `apps/learning-agent/dist/**/*.test.*`、无 `desktop-test-doubles.ts`、无 `electron/tsconfig.json`。

历史归档（仅作证据，不作为本轮交付物）：

| 归档目录 | 字节 | SHA256 | 说明 |
| --- | --- | --- | --- |
| `history/0.8.0-alpha.1-ae14d562/` | 178,325,000 | `ae14d562…` | 修复前旧包 |
| `history/0.8.0-alpha.1-3387572d/` | 178,331,451 | `3387572d…` | R1 上一轮候选 |
| `history/0.8.0-alpha.1-e2ca6aac/` | 178,343,448 | `e2ca6aac…` | R1 首次重建（含测试辅助） |
| `history/0.8.0-alpha.1-462b766c/` | 177,820,376 | `462b766c…` | R1 交付候选 |
| `history/0.8.0-alpha.1-40232daa/` | 177,825,792 | `40232daa…` | R2 交付候选 |

内容检查盲区（不得宣称"绝对无秘密 / 个人数据"）：`desktop-verify-win.mjs` 只扫描打包的 `electron/` 与 `apps/` 下 ≤4 MB 的 `js/cjs/mjs/json` 文本并匹配两种密钥模式；未扫描 `node_modules`（含上游包自带 `*.test.js`，如 `@llamaindex/liteparse`）、二进制、>4 MB 文件、图片与 `*.map`；`web/dist` 不在扫描范围内。依赖闭包检查只覆盖 `highlight.js` 说明符；未读取真实 Markdown。

## 4. G01–G22 门禁矩阵（原门禁不变）

| 编号 | 门禁 | 结论 | 证据 / 说明 |
| --- | --- | --- | --- |
| G01 | R2 前置缺陷修复并回归 | **PASS** | 前序 `ac7e9f3` / `06be5bd`；本轮全量回归通过 |
| G02 | 前后端类型检查 | **PASS** | 后端 tsc 0 错误；前端 tsc 0 错误；Electron `checkJs` 0 错误 |
| G03 | `npm run build` | **PASS** | 后端 + 前端构建成功；`dist/server.js` 含 `x-inno-shutdown-token`、`INNO_SHUTDOWN_TOKEN`、`drainPendingAsyncWrites` |
| G04 | 全量测试无新增失败 | **PASS** | 282 文件通过；3518 通过 / 3 跳过（均为环境预存跳过）/ 0 失败 |
| G05 | Electron 测试 | **PASS** | 9 文件 / 127 例通过，0 跳过（junction 用例真实执行；含生产关闭客户端 10 例） |
| G06 | 一键 Windows 构建 | **PASS** | `npm run desktop:dist:win` exit 0（提交 `c6aa956`） |
| G07 | 实际生成 NSIS EXE | **PASS** | 177,828,984 字节，有效 PE，`NotSigned` |
| G08 | 安装包内容检查 | **PASS（有盲区）** | 运行文件齐全、无密钥/用户数据/开发目录、依赖闭包 OK；盲区见 §3 |
| G09 | 实际安装成功 | **NOT RUN** | 安全边界：当前账户禁止安装；无授权隔离 VM / 测试账户 |
| G10 | 桌面应用独立启动 | **NOT RUN** | 同上；仅模拟测试覆盖 bootstrap → 就绪 → 开窗 |
| G11 | 不依赖系统 Node/npm | **PARTIAL** | 结构上由 `process.execPath + ELECTRON_RUN_AS_NODE` 保证；未实际启动验证 |
| G12 | 不依赖开发服务器 / 源码 | **PARTIAL** | 静态资源与后端均打入包内；未实际启动验证 |
| G13 | 无 API Key 可进入 | **PARTIAL** | 首启配置为本地占位（`127.0.0.1:9`、空 key、无上游端点），有单测；未实际进入验证 |
| G14 | 后端自动启动 | **PARTIAL** | 代码路径 + 模拟 bootstrap 测试；未实际启动验证 |
| G15 | 单实例运行 | **NOT RUN** | `requestSingleInstanceLock` 已接入；未运行验证 |
| G16 | 端口冲突处理 | **PARTIAL** | 归属判定（pid/token）与占用回退有模拟测试；未运行时验证 |
| G17 | 课程及学习数据持久化 | **NOT RUN** | 合成课程落盘 / 重读仅在进程内集成测试验证，真实桌面未运行 |
| G18 | L2 / L3 运行能力 | **NOT RUN** | — |
| G19 | 模拟模型学习流程 | **NOT RUN** | — |
| G20 | 第二次针对性验证桌面回归 | **NOT RUN** | — |
| G21 | 完全退出无残留后端 | **NOT RUN** | 关闭授权、结果分类、待写入排空有模拟与进程内测试；真实 3 次 <10 s 退出未执行 |
| G22 | 卸载 / 重装数据保留 | **NOT RUN** | 仅配置 `deleteAppDataOnUninstall: false`，未验证 |
| G23 | 安装包不含密钥 / 个人数据 | **PASS（有盲区）** | 目录检查 + 两种模式扫描；盲区见 §3 |
| G24 | SHA256 与构建清单 | **PASS** | `SHA256SUMS.txt`、`build-manifest.json`（区分构建代理时间与校验时 Git 状态） |
| G25 | 真实模型调用 0 | **PASS** | 全程未调用真实模型 / API / 模型列表 / 密钥探测 |
| G26 | Git 提交与文档完整 | **PARTIAL（待独立复核）** | 分阶段本地提交已存在；完整性由独立复核判定，不提前记 PASS |

### 4.1 补充门禁（R2，不改变原 G01–G22 标准）

| 编号 | 门禁 | 结论 | 证据 |
| --- | --- | --- | --- |
| S01 | 健康接口不泄露特权关闭凭据；身份与关闭授权分离 | **PASS** | `server.desktop-shutdown.test.ts`（6 例）；`bootstrap.test.ts` 身份 token 不作关闭凭据 |
| S02 | 关闭凭据每代独立、仅父子持有、不进日志/URL/健康/持久化 | **PASS** | 上条 + `bootstrap.test.ts` "logs never contain either token" |
| S03 | 关闭请求边界校验（Host / Origin / Sec-Fetch / 回环） | **PASS** | `server.desktop-shutdown.test.ts` |
| S04 | 非桌面 / 无凭据部署不启用关闭路由 | **PASS** | 同上 |
| S05 | 退出结果真实性（内部超时 / 连接强断 / 关闭失败 / 排空失败 / 清理失败 / 重复信号均非 clean） | **PASS** | `process-fallback.test.ts` 17 例；`readiness.test.ts`；`bootstrap.test.ts` |
| S06 | 异步待写入追踪与排空（课程 / 学习记录 / 会话 / L2 manifest；L3 同步） | **PASS** | `pending-writes.test.ts` 4 例；`server.desktop-shutdown.test.ts` 课程落盘复核 |
| S07 | 停止失败不重启、不启动第二后端 | **PASS** | `bootstrap.test.ts` "aborts restart…" |
| S08 | 搜索窗口统一 readiness、旧代次窗口/结果失效 | **PASS** | `bootstrap.test.ts` 4 例 |
| S09 | 沙箱派生真实写目录与关键文件链接拒绝；主进程环境白名单 | **PASS** | `sandbox.test.ts`（含 4 个真实 junction 用例，0 SKIP）；`desktop-smoke` dry-run |
| S10 | 新候选由已提交源码构建且关键文件哈希一致 | **PASS** | `c6aa956`；§3 哈希对照 |
| S11 | 真实 Windows 生命周期（安装/启动/退出/卸载/重装） | **NOT RUN** | 受安全边界阻断 |
| S12 | 生产关闭客户端与真实后端协议一致（node:http，不带被拒绝浏览器头，同一模块被主进程与集成测试使用） | **PASS** | `shutdown-client.test.ts` 10 例；`server.desktop-shutdown.test.ts` 6 例；`bootstrap.test.ts` |
| S13 | 排空期间写入失败（含快照后新增失败）非 clean；超时不重复结算；历史失败不污染；真实所有者并发排空并回读 | **PASS** | `pending-writes.test.ts` 11 例；`process-fallback.test.ts` 18 例；`bootstrap.test.ts` 退出码 73 非 clean |

**未证明即 PARTIAL。** G09/G10/G15/G17–G22 为运行类门禁，必须真实安装后验收。

## 5. 状态汇总

| 项 | 状态 |
| --- | --- |
| E5.3-A | **PARTIAL** |
| E5.3-B | **NOT STARTED** |
| 真实模型调用 | **0** |
| 历史用户数据是否丢失 | **UNKNOWN**（见 test-isolation-incident.md） |
| 真实安装 / 启动 / 退出 / 卸载 / 重装 / 学习持久化 | **NOT RUN**（受安全边界阻断） |

## 6. 独立 Windows 环境后续最小验收清单

1. 环境：既有、另行授权的独立 Windows VM 或系统级隔离测试账户（隔离注册表、快捷方式、`%APPDATA%`、`Program Files`）；只换安装目录或 `APPDATA` 环境变量不算。不得在本机当前账户执行。
2. 校验安装包：`SHA256SUMS.txt` 与 `3a86fb76…` 一致；记录 `NotSigned`。
3. 安装：EXE 放仓库外；分别测默认目录与含中文/空格的目录；确认快捷方式与卸载入口。
4. 启动（无 Node/npm、无开发服务器、无 API Key）：`/health` 的 `pid` 与本轮子进程一致且携带本次 `runtime_token`，**且健康响应不含任何关闭凭据**；`/api/settings`、`/api/courses` 200；未就绪时托盘 / 第二实例 / activate / Ctrl+K 只显示加载窗口。
5. 单实例与端口：重复启动只保留一个实例；隔离占用 3000 时回退到随机端口且不连接外部进程。
6. 退出：连续 3 次正常退出，各 <10 s；日志出现 `outcome=clean (clean)`、端口释放、无残留子进程（只按本轮 PID / 创建时间 / 父子关系判定，不按进程名）；另测有活动 SSE 流时退出（应为 `connections-force-closed` 而非 clean）、无响应子进程（`force-killed` / `kill-failed`）、启动中退出、重复退出。
7. 搜索窗口：退出/重启期间按 Ctrl+K 不得恢复旧窗口；重启后搜索窗口只在新端口出现。
8. 数据：用正常界面创建合成课程 / 资料 / 会话 / 证据，退出重启保留；同版本覆盖安装保留；卸载后安装目录移除而数据保留；重装恢复；记录 ID 与数量摘要。
9. 沙箱演练：在隔离环境用 `desktop-smoke.mjs` dry-run 校验后再按批准的沙箱根启动，确认 userData / Documents / TEMP / APPDATA / data/{learner,l2,l3,log,sessions} / config / skills / workspace 全部落在批准根内。
10. 记录脱敏截图与命令输出到 `docs/e5/E5.3-A/assets/`，完成后才可把对应 G 门禁改为 PASS。
