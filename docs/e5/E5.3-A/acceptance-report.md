# E5.3-A-R1 验收报告（Codex 独立复核后收尾）

## 结论：**PARTIAL**

工程侧在本轮全部通过：类型检查（后端 / 前端 / Electron checkJs）、Electron 95 例、全量 3463 例、生产构建、修正后的依赖闭包（含负向夹具）、NSIS 安装包重新生成与结构校验。

**但真实安装、启动、退出、卸载、重装与学习数据持久化一项都没有执行**（**NOT RUN**）：当前账户被明确禁止实际启动、安装、卸载或重装桌面程序，直到具备另行授权的独立 Windows VM / 测试账户。因此 G09/G10/G15/G17–G22 全部未证明。

不得把本报告读成 PASS。历史用户数据是否曾受损：**UNKNOWN**。真实模型 / API 调用：**0**。E5.3-B：**NOT STARTED**。

---

## 1. 基线

| 项 | 值 |
| --- | --- |
| 分支 | `feat/e53-a-windows-desktop-alpha` |
| 起点 HEAD | `7f7d121`（上一轮 test(desktop)） |
| 前序提交 | `dc88cdb` build、`a4ed809` fix、`7f7d121` test |
| 本轮提交 | `63451a1` fix(desktop)、`1579102` test(desktop)、`35241b3` build(desktop)、本轮 docs(desktop)（见 `git log`） |
| 版本 | 0.8.0-alpha.1（最终目标 v0.8.0-beta.1，本轮不升级） |
| appId | com.mylearningagent.desktop |
| 真实模型调用 | **0**（含模型列表、密钥探测） |

## 2. 本轮针对 Codex 独立复核的修复

### 2.1 P2 就绪门禁统一（`electron/main.js`、`electron/bootstrap.test.ts`）

- 所有打开主窗口的入口（`showMainWindow` / `openMainWindow`，被托盘点击与菜单、`second-instance`、`activate`、搜索入口、启动完成调用）都经过同一个门禁 `isBackendReadyNow()`：只有**当前启动代次**、**当前子进程引用**、**pid**、**端口**都一致且子进程未退出（`exitCode`/`signalCode` 均为 null）时才允许创建窗口并加载 `http://127.0.0.1:<port>`；否则只显示加载窗口，绝不提前加载 localhost。
- 就绪状态是显式且带代次的 `readiness = { state, generation, port, pid, reason }`；每次 spawn、退出、重启、退出应用都使旧代次失效。
- `probeBackend(generation, child, port)` 绑定代次/子进程/端口；`waitForReady` 在每次异步探测**前后**与真正 `loadURL` 前再次核对代次、进程引用、PID、`exitCode`/`signalCode`、端口；旧代次的延迟响应只会得到 `aborted`，不会把新代次标成 ready。
- 端口探测与子进程使用同一个 `port` 值；3000 被占用时回退到随机空闲端口，探测也指向回退端口。
- 探测抛错（编程错误）立即返回 `unusable` 并弹出启动失败对话框，不再被吞掉后重试 60 秒。
- 重启（`restartServer`）：立即使旧 readiness 失效、销毁旧主窗口（带 `tearingDownForRestart` 标记避免被当作关闭应用）、显示加载窗口，等新代次就绪后才在新端口打开新窗口。
- `electron/bootstrap.test.ts` 用模拟 Electron + 合成子进程 + 假 net/fetch 覆盖：正常启动、未就绪时托盘/第二实例/activate、端口冲突回退、探测中退出、延迟旧响应、重启换端口、身份（pid）不匹配、初始化抛错不重试 60 秒。

### 2.2 P3 可观测、幂等的优雅退出（`electron/main.js`、`apps/learning-agent/src/server.ts`、`apps/learning-agent/src/utils/process-fallback.ts`、`electron/desktop-runtime.js`）

- **Windows 上 `child.kill()` 是强制终止，不能作为优雅退出证据。** 现在主进程先 `GET /health` 核对 `pid` 与本次启动的 `runtime_token`，确认端口上就是自己的子进程后，再 `POST /api/desktop/shutdown`（带 `x-inno-runtime-token`）。后端仅在该令牌存在且匹配时（`timingSafeEqual`）接受，复用已有的 `createGracefulShutdownHandler`：停止接受新连接、立即关闭空闲连接、短暂宽限后切断残留流（`closeAllConnections`）、关闭 HTTP/WS 后 `exit(0)`；无令牌（CLI / Web 部署）时该路径不存在（404）。
- 主进程等待真实的 `exit` 事件与端口释放，并按结果区分：`clean`（优雅请求被接受、退出码 0、无信号、端口已释放）、`exited-abnormal`、`force-killed`（宽限超时后升级强杀并确认退出）、`kill-failed`（强杀后仍未退出）、`port-still-listening`、`ownership-unknown`（无法证明监听者归属时绝不向该监听者发关闭请求，只终止自己持有的子进程句柄）、`not-running`。只有 `clean` 记为 clean；日志明确打印 `(clean)` 或 `(NOT clean)`。
- 强杀后仍等待实际退出与端口释放；`kill-failed` 不会假装退出完成，看门狗保持武装并在有界时间后 `app.exit(1)`（`WATCHDOG forced exit … NOT a clean exit`）。
- 重复 / 并发 `before-quit` 共用一次停止尝试（`quitShutdown` + `stopInFlight`）；启动中退出、探测中退出都会在代次失效后安全收敛。
- 关闭偏好：`ui-state.json` 的回退值记录被它替换的配置值（`closeBehaviorBase`）；当 `config.json` 仍为首启写入的 `ask` 时回退值生效，不再被 `ask` 遮蔽；用户在设置页修改后（后端写入 config）以新配置为准。主进程仍不写 `config.json`（单一写者）。
- 历史 90 秒退出超时：原因仍未确定（旧脚本未隔离、可能停在 `ask` 弹窗），保持 **FAILED / UNKNOWN**，未以本轮测试冒充历史根因。

### 2.3 P1 沙箱（`electron/sandbox.js`、`electron/main.js`、`scripts/desktop-smoke.mjs`）

- `INNO_DESKTOP_SANDBOX_DOCUMENTS` 现在是**必填**，缺失即拒绝启动（不再回退真实 Documents）。
- 除 root / userData / Documents 外，`sessionData`、`TEMP`/`TMP`、`HOME`/`USERPROFILE`、`APPDATA`、`LOCALAPPDATA`、`INIT_CWD` 以及 `config`/`data`/`logs`/`sessions`/`skills`/`workspace` 全部由批准根派生；主进程创建并 realpath 复核，`app.setPath` 后对 `userData`/`documents`/`sessionData`/`temp` 逐个回读比对；子进程环境为白名单（不继承 API Key / 代理凭据）。
- 拒绝：相对路径、盘符相对（`C:foo`）、盘符根（`C:\`）、无盘符根路径（`/foo`）、UNC / 设备路径（`\\server`、`\\?\`、`\\.\`）、含 `..` 段、NUL 或非法字符、普通文件冒充目录、不存在的目录、symlink / junction / reparse point（含通过内部链接逃出根）、与真实 profile / 源码 / 安装目录 / `process.cwd()` 重叠；Windows 下大小写不敏感比较。
- `desktop-smoke.mjs` 是**仅 dry-run** 的校验器：与主进程调用同一组函数，要求 `--documents`，打印派生布局与子进程环境键，不创建进程、不创建目录、不读取用户数据。

### 2.4 P6 依赖闭包（`scripts/desktop-depcheck.mjs`、`electron/depcheck.test.ts`）

- 实测 Node 24.14 下 `import.meta.resolve(spec, parent)` 的第二参不生效（从 eval 模块所在目录解析，命中根级 `highlight.js@11.12.0` 并抛 `ERR_PACKAGE_PATH_NOT_EXPORTED`），上一版"通过"是假阳性。
- 修正：以 importer 所在目录为 cwd 运行 `node --input-type=module -e`，让 Node 真实 ESM 解析器从 `syntax-highlight.js` 自己的位置向上查找 `node_modules`；解析后用 `realpath` + `path.relative` 判定目录边界（不再用 `startsWith`），要求每个文件都落在**嵌套**的 `@earendil-works/pi-coding-agent/node_modules/highlight.js` 内，并输出根 / 嵌套版本、解析路径所属版本与合成高亮字节数。
- 合成负向夹具（`electron/depcheck.test.ts`，临时目录副本，不改真实 `node_modules`）：根 11.12.0 / 嵌套 10.7.3 版本不同（必须解析到嵌套）、嵌套缺失只剩根 v11（失败 `ERR_PACKAGE_PATH_NOT_EXPORTED`）、嵌套为 v11 子路径不支持（失败）、解析逃逸到包外父级 `node_modules`（失败）、importer 缺失（失败）。
- 当前打包结果：`dependency closure: OK — 23 highlight.js specifier(s) resolved from the packaged importer to nested highlight.js@10.7.3 (root highlight.js@10.7.3 present, not used); synthetic highlight 199 bytes`。包内根级与嵌套均为 10.7.3；检查证明实际解析目标是嵌套路径而非根级副本。未升级 `xlsx` / `rimraf`，未读取真实 Markdown。

### 2.5 P7 回归、构建与产物（见 §3、§4 与 engineering-validation.md）

- 针对性回归：`tsc -p electron/tsconfig.json`（checkJs）、`npx vitest run electron`、`process-fallback.test.ts`、`server.desktop-shutdown.test.ts`、后端 / 前端 tsc、`npm run build`。
- 行为修改稳定后执行一次全量回归：**280 文件通过；3463 通过 / 3 跳过 / 0 失败**。
- 打包排除项：`!electron/desktop-test-doubles.ts`、`!electron/tsconfig.json`、`!apps/learning-agent/dist/**/*.test.*`，新候选不再携带测试辅助文件与 171 个编译后的后端测试文件。
- 新候选由提交 `35241b3` 的源码构建；构建时工作区仅有未提交的 `README.md`（文档，不打包）与未跟踪的 `docs/e5/E5.3-A/`、`.tmp_*`（不打包）。上一候选 `e2ca6aac` 与更早的 `3387572d`、`ae14d562` 均归档在 `dist-electron/history/`。

### 2.6 P8 文档与提交

- 更正：删除不存在的提交 `dc0a10f`；G26 不再提前记为 PASS；删除"`child.kill` 即优雅退出""卸载保留数据已成立""测试已覆盖 bootstrap"等无证据断言。
- 分阶段本地提交：`fix(desktop)`、`test(desktop)`、`build(desktop)`、`docs(desktop)`；未 `git add .`、未 `reset --hard`、未 `clean -fd`、未推送；`.tmp_maas/`、`.tmp_repro/` 保留且未提交；未提交 EXE / 凭据 / 数据库。

## 3. 新候选产物

| 项 | 值 |
| --- | --- |
| 文件 | `dist-electron/My-Learning-Agent-Setup-0.8.0-alpha.1-x64.exe` |
| 绝对路径 | `D:\wo\code\My-Learning-Agent\dist-electron\My-Learning-Agent-Setup-0.8.0-alpha.1-x64.exe` |
| 字节 | **177,820,376**（169.6 MB） |
| SHA256 | **`462b766c0453756ca5bdbe8b6d64d19601438fb58ac51892cc5d1443262a039d`** |
| 签名 | `NotSigned`（无证书，不伪造） |
| 构建来源提交 | `35241b3eddc6c3f2fca97e7330e3b16badda385e`（`build(desktop)`） |
| 构建开始 / 结束（UTC） | 2026-12-24T21:36:11Z / 2026-12-24T21:41:44Z |
| 安装包 mtime（UTC） | 2026-12-24T21:41:42.832Z |
| 校验时间（UTC） | 2026-12-24T21:41:51.186Z |
| 构建时工作区差异 | 仅 `M README.md`（不打包）、未跟踪 `docs/e5/E5.3-A/`、`.tmp_maas/`、`.tmp_repro/`（不打包）；所有被打包源码与提交 `35241b3` 一致 |
| 校验时 Git 状态（manifest） | `gitCommitAtVerification=35241b3…`、`workingTreeDirtyAtVerification=true`（因文档未提交；manifest 字段名明确是校验时状态，不冒充构建来源） |
| Node / npm / Electron / electron-builder | 24.14.0 / 11.9.0 / 42.3.0 / 26.8.1 |
| lockfile SHA256 | `456ddbf0d2f93d4d2bc442c624832ec295546e2a3389cff673f93c1eb292425b` |

包内关键文件与源码 / 构建产物 SHA256 一致：`electron/main.js` `76cab934…`、`electron/sandbox.js` `069c0995…`、`electron/readiness.js` `ce6e1420…`、`electron/desktop-runtime.js` `1f853b25…`、`apps/learning-agent/dist/server.js` `85d5bc1c…`、`apps/learning-agent/web/dist/index.html` `9dc3a4ca…`。

历史归档（仅作证据，不作为本轮交付物）：

| 归档目录 | 字节 | SHA256 | 说明 |
| --- | --- | --- | --- |
| `history/0.8.0-alpha.1-ae14d562/` | 178,325,000 | `ae14d562…` | 修复前旧包 |
| `history/0.8.0-alpha.1-3387572d/` | 178,331,451 | `3387572d…` | 上一轮候选（7f7d121 + 未提交工作区） |
| `history/0.8.0-alpha.1-e2ca6aac/` | 178,343,448 | `e2ca6aac…` | 本轮首次重建（仍含测试辅助文件） |

内容检查盲区（不得宣称"绝对无秘密 / 个人数据"）：`desktop-verify-win.mjs` 只扫描打包的 `electron/` 与 `apps/` 下 ≤4 MB 的 `js/cjs/mjs/json` 文本并匹配两种密钥模式；未扫描 `node_modules`（其中包含上游包自带的 `*.test.js` 文件，例如 `@llamaindex/liteparse`，属第三方源码）、二进制、>4 MB 文件、图片与 `*.map`（已被排除）。`web/dist` 与大部分 `node_modules` 不在扫描范围内。

## 4. G01–G22 门禁矩阵

| 编号 | 门禁 | 结论 | 证据 / 说明 |
| --- | --- | --- | --- |
| G01 | R2 前置缺陷修复并回归 | **PASS** | 前序 `ac7e9f3` / `06be5bd`；本轮全量回归通过 |
| G02 | 前后端类型检查 | **PASS** | 后端 tsc 0 错误；前端 tsc 0 错误；Electron `checkJs` 0 错误 |
| G03 | `npm run build` | **PASS** | 后端 + 前端构建成功，`dist/server.js` 含 `pid: process.pid` 与 `/api/desktop/shutdown` |
| G04 | 全量测试无新增失败 | **PASS** | 280 文件通过；3463 通过 / 3 跳过 / 0 失败 |
| G05 | Electron 测试 | **PASS** | 8 文件 / 95 例通过（含 bootstrap、退出、沙箱、depcheck 负向） |
| G06 | 一键 Windows 构建 | **PASS** | `npm run desktop:dist:win` exit 0（提交 `35241b3`） |
| G07 | 实际生成 NSIS EXE | **PASS** | 177,820,376 字节，有效 PE，`NotSigned` |
| G08 | 安装包内容检查 | **PASS（有盲区）** | 运行文件齐全、测试辅助与编译测试已排除、无密钥/用户数据/开发目录、依赖闭包 OK；盲区见 §3 |
| G09 | 实际安装成功 | **NOT RUN** | 安全边界：当前账户禁止安装；无授权隔离 VM / 测试账户 |
| G10 | 桌面应用独立启动 | **NOT RUN** | 同上；仅模拟测试覆盖 bootstrap → 就绪 → 开窗 |
| G11 | 不依赖系统 Node/npm | **PARTIAL** | 结构上由 `process.execPath + ELECTRON_RUN_AS_NODE` 保证；未实际启动验证 |
| G12 | 不依赖开发服务器 / 源码 | **PARTIAL** | 静态资源与后端均打入包内；未实际启动验证 |
| G13 | 无 API Key 可进入 | **PARTIAL** | 首启配置为本地占位（`127.0.0.1:9`、空 key、无上游端点），有单测；未实际进入验证 |
| G14 | 后端自动启动 | **PARTIAL** | 代码路径 + 模拟 bootstrap 测试；未实际启动验证 |
| G15 | 单实例运行 | **NOT RUN** | `requestSingleInstanceLock` 已接入；未运行验证 |
| G16 | 端口冲突处理 | **PARTIAL** | 归属判定（pid/token）与占用回退有模拟测试；未运行时验证 |
| G17 | 课程及学习数据持久化 | **NOT RUN** | — |
| G18 | L2 / L3 运行能力 | **NOT RUN** | — |
| G19 | 模拟模型学习流程 | **NOT RUN** | — |
| G20 | 第二次针对性验证桌面回归 | **NOT RUN** | — |
| G21 | 完全退出无残留后端 | **NOT RUN** | 优雅退出路径、结果分类与端口释放检查已有模拟与后端集成测试（进程内）；真实 3 次 <10s 退出未执行 |
| G22 | 卸载 / 重装数据保留 | **NOT RUN** | 仅配置 `deleteAppDataOnUninstall: false`，未验证 |
| G23 | 安装包不含密钥 / 个人数据 | **PASS（有盲区）** | 目录检查 + 两种模式扫描；盲区见 §3 |
| G24 | SHA256 与构建清单 | **PASS** | `SHA256SUMS.txt`、`build-manifest.json`（区分构建代理时间与校验时 Git 状态） |
| G25 | 真实模型调用 0 | **PASS** | 全程未调用真实模型 / API / 模型列表 / 密钥探测 |
| G26 | Git 提交与文档完整 | **PARTIAL（待独立复核）** | 分阶段本地提交已存在且工作区只余未跟踪文档 / 临时目录；是否满足交付完整由独立复核判定，不提前记 PASS |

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
2. 校验安装包：`SHA256SUMS.txt` 与 `462b766c…` 一致；记录 `NotSigned`。
3. 安装：EXE 放仓库外；分别测默认目录与含中文/空格的目录；确认快捷方式与卸载入口。
4. 启动（无 Node/npm、无开发服务器、无 API Key）：确认 `/health` 的 `pid` 与本轮子进程一致且携带本次 `runtime_token`，`/api/settings`、`/api/courses` 200；未就绪时托盘 / 第二实例 / activate 只显示加载窗口。
5. 单实例与端口：重复启动只保留一个实例；隔离占用 3000 时回退到随机端口且不连接外部进程。
6. 退出：连续 3 次正常退出，各 < 10s；日志出现 `outcome=clean (clean)`、端口释放、无残留子进程（只按本轮 PID / 创建时间 / 父子关系判定，不按进程名）；另测启动中退出、重复退出、无响应子进程（应 `force-killed` / `kill-failed` 而非 clean）。
7. 数据：用正常界面创建合成课程 / 资料 / 会话 / 证据，退出重启保留；同版本覆盖安装保留；卸载后安装目录移除而数据保留；重装恢复；记录 ID 与数量摘要。
8. 沙箱演练：在隔离环境用 `desktop-smoke.mjs` dry-run 校验后再按批准的沙箱根启动，确认 userData / Documents / TEMP / APPDATA 等全部落在批准根内。
9. 记录脱敏截图与命令输出到 `docs/e5/E5.3-A/assets/`，完成后才可把对应 G 门禁改为 PASS。
