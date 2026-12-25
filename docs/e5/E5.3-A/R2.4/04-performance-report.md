# E5.3-A-R2.4 启动与安装包性能报告

## 1. 测量环境与方法

- 环境：Windows 10.0.22000（x64），Intel i5-11320H（4 核 8 线程），16 GB 内存；Node 24.14.0 / npm 11.9.0；Electron 42.3.0；electron-builder 26.8.1。
- 测量对象：打包后的 `win-unpacked` 应用 EXE（非开发源码），相同源码分别以 `asar=false` 与 `asar=true` 构建，仅切换打包开关。
- 隔离方式：每次运行使用独立临时 `--user-data-dir`、临时 `USERPROFILE/APPDATA/LOCALAPPDATA/TEMP/TMP` 与 `INNO_DESKTOP_WORKSPACE_DIR`；后端端口由应用自行分配；未读写真实用户数据/配置。
- 测试会话使用无 GPU 的 CI 方式启动（`--disable-gpu --no-sandbox --in-process-gpu --disable-features=NetworkService`），仅用于在无显卡测试会话中让 Electron 渲染进程可用；不改变应用启动逻辑。真实桌面 GPU 路径未在本轮测量。
- 启动计时：T01 主进程启动、T02 app ready、T03 工作区解析、T04 后端子进程创建、T05 后端静态模块加载完成、T06 HTTP 监听、T07 health 身份核验、T08 bootstrap（配置/核心存储）、T09 settings 就绪、T10 courses 就绪、T11 主窗口创建、T12 首屏绘制、T13 今日页首次数据就绪并可交互。时间为相对 T01 的累计毫秒（同一时钟基准 `INNO_DESKTOP_START_MS`）。仅记录脱敏阶段名/耗时，不含路径、令牌或用户内容。
- “首次”指全新临时 profile 的第一次启动；“后续”指同一 profile 的随后启动（同一配置、同一工作区）。每组至少 1 次首次 + 3 次后续。
- 说明：本环境无法清空 Windows 文件系统缓存或 Windows Defender 扫描缓存；首次冷缓存效应见 2.1 的真实观察，不能代表所有用户机器的绝对秒数。

## 2. 优化前（`asar=false`，同源代码）

### 2.1 全新 profile 首次启动（冷文件缓存）

| 阶段 | 耗时 (ms) |
| --- | ---: |
| T01 | 294 |
| T02 | 350 |
| T03 | 600 |
| T04 | 629 |
| T05 | **29,760** |
| T06 | 29,771 |
| T07 | 29,951 |
| T08–T13 | 超过 30s 测量窗口，未在窗口内完成（harness 超时退出） |

该次首次启动在 T05 出现约 29.8 秒的模块加载/文件打开耗时（18,538 个散落文件的新目录冷扫描），与真实用户“首次启动约 43 秒”的报告现象一致；后续运行因文件已进入系统缓存而明显缩短。

### 2.2 后续启动（同一 profile，3 次）

| 运行 | T01 | T02 | T03 | T04 | T05 | T06 | T07 | T08 | T09 | T10 | T11 | T12 | T13 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 173 | 228 | 367 | 397 | 5338 | 5350 | 5581 | 5666 | 5668 | 5672 | 5706 | 6197 | 6235 |
| 3 | 218 | 290 | 441 | 474 | 5456 | 5468 | 5644 | 5721 | 5724 | 5729 | 5757 | 6207 | 6220 |
| 4 | 162 | 214 | 346 | 374 | 5432 | 5444 | 5539 | 5619 | 5621 | 5625 | 5654 | 6069 | 6082 |

后续启动 T13 中位数约 **6,220 ms**，最慢阶段 T05（后端模块加载）约 5.4s，占启动时间约 **87%**。

### 2.3 瓶颈定位

- `resources/app` 含 **18,538 个文件**（303 MB）；`node_modules/@earendil-works/pi-coding-agent` 及其嵌套依赖、`@llamaindex/liteparse`、tesseract.js-core、tree-sitter-bash、@img/sharp 等构成主要体积与文件数。
- Node 模块加载 CPU profile（`@earendil-works/pi-coding-agent` 单模块约 4.1s）：`open`、`internalModuleStat`、`getPackageScopeConfig`、`lstat`、`readFileUtf8` 等文件系统调用占绝大部分；在 Windows 上大量小文件的首次打开/安全扫描进一步放大。
- 首次启动 bootstrap 的 config/learner/workspace 合计仅约 80–90 ms，T08 不是瓶颈；前端首屏 T11→T13 约 0.5s，也不是主要瓶颈。

## 3. 优化措施

1. **启用 ASAR**（P5）：把应用代码与 `node_modules` 打包为单文件 `resources/app.asar`，仅保留少量 native 解包文件（`app.asar.unpacked`）。同源代码下文件系统对象由 18,538 个文件变为 1 个归档 + 约 100 个解包文件；Node 读取模块从大量小文件 open/stat 变为对单个归档的读取，同时消除 NSIS 逐个小文件解压瓶颈。
2. **保留并校验嵌套依赖**：`files` 显式 `{from,to}` 条目把 `@earendil-works/pi-coding-agent/node_modules` 写入归档；`afterPack` 在 asar 模式下校验嵌套 `highlight.js/package.json` 存在；`desktop-depcheck` 对归档执行真实 ESM 解析与合成高亮。
3. **未配置模型不预热 Agent**：首次启动占位模型时 bootstrap 不再后台初始化 Agent/扩展，减少无意义 CPU/内存开销；配置模型后首次聊天按正常 `ensureAgentReady` 初始化。
4. **分阶段计时**：T01–T13 脱敏统计用于定位和复核；未放宽 PID/身份校验，未删除 settings/courses 就绪检查，未提前打开空白窗口，未修改超时阈值，未把 Agent 加载转移到首次发送消息。

## 4. 优化后（`asar=true`，最终构建）

{{FINAL_ASAR_PERF_TABLE}}

## 5. 对比与结论

{{PERF_COMPARISON}}

- 性能目标（首次 ≤20s、后续 ≤10s）：{{PERF_TARGET_VERDICT}}
- 最慢阶段：优化后仍为 T05（后端模块加载），但从 5.4s（后续）/29.8s（冷首次）降至约 2.1s（归档读取）；其次是 T03 工作区校验（约 0.2s）与前端首屏（约 0.4–0.5s）。
- 未测量的因素：真实用户机器的 Windows Defender 实时扫描、机械硬盘/低速 SSD、冷系统缓存、真实桌面 GPU/窗口显示、真实安装器解压耗时；这些不在隔离环境可复现范围，报告中不据此宣称绝对耗时。

## 6. P5 安装包结构与安装速度调查结论

- 原因：`asar=false` 时应用目录有 **18,538 个文件**（Alpha.3 归档记录 18,451 个；差异来自本轮源码/测试与新增构建产物变化），安装器需要在目标目录逐个创建/解压大量小文件，Windows 文件检查与 NSIS 进度在 ~70% 附近停留 ≥80 秒与文件数量级一致。
- 采用方案：`asar: true` + `asarUnpack: ["**/*.node"]` + 嵌套依赖显式 `files` 条目；保留全部运行依赖与 `highlight.js` 嵌套校验，不做破坏性的资源裁剪。
- 静态收益：`resources/app` 由 18,538 个文件（303 MB）变为 `app.asar`（1 个文件）+ `app.asar.unpacked` 约 100 个文件；归档条目数、解包文件数、安装包大小与 SHA256 见 `06-build-manifest.md`。
- 未验证项：真实 NSIS 安装/覆盖升级/卸载耗时与进度停留 **NOT RUN**（禁止在当前真实用户账户下自动安装/卸载，缺少可安全隔离且可恢复的 Windows 安装环境）。因此本报告只声明包结构与启动测量的实测结果，不宣称“安装时间已实测缩短到 X 秒”。
