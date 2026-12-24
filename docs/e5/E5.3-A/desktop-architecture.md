# E5.3-A 桌面架构、数据路径与测试隔离

## 1. 运行链路

```
桌面/开始菜单快捷方式
  → Electron 主进程 electron/main.js
      → 沙箱守卫（可选，见 §3；显式 ROOT + USERDATA + DOCUMENTS）
      → app.getPath("userData") 解析用户数据目录
      → 首启配置 / 旧数据询问（沙箱运行不探测旧数据家）
      → 端口探测（3000，占用则回退随机端口）
      → spawn(<electron.exe> --server --port N, ELECTRON_RUN_AS_NODE=1)
      → 归属式就绪判定（readiness.js：token + pid + settings 形状 + courses 形状）
      → 代次门禁（isBackendReadyNow）通过后才在 127.0.0.1:<N> 打开主窗口
  → 后端 apps/learning-agent/dist/server.js
      → session / learning store / course store / L1-L3
      → 提供 API 与 apps/learning-agent/web/dist 静态资源
```

关键约束：

- 后端以 `process.execPath + ELECTRON_RUN_AS_NODE` 启动，**不依赖系统 Node/npm**；`windowsHide: true` 不弹黑框。
- 后端只监听 `127.0.0.1`，不暴露到局域网。
- 单实例由 `app.requestSingleInstanceLock()` 保证；第二次启动调用 `showMainWindow`，经就绪门禁后聚焦已有窗口。
- **就绪门禁（P2）**：托盘、`second-instance`、`activate`、搜索、启动完成都经过同一门禁。只有当前 `generation`、子进程引用、`pid`、端口一致且子进程未退出时才允许打开/加载主窗口；否则只显示 `loading.html`。探测前后与 `loadURL` 前重复核对；旧代次响应被忽略；后端退出、重启、退出应用立即使旧就绪失效。
- **关闭授权（P0-01）**：`/health` 只回显每代独立的身份 token（不授权任何操作）；关闭请求使用独立的每代私有关闭凭据（`INNO_SHUTDOWN_TOKEN`，仅父进程与子进程环境持有），仅显式桌面模式启用，并校验 Host / 无 Origin / 无 Sec-Fetch-* / 回环对端。
- **优雅退出（P0-02）**：主进程先 `/health` 证明归属，再带私有关闭凭据调用 `POST /api/desktop/shutdown`；后端复用 `createGracefulShutdownHandler`（关监听、关空闲连接、宽限后切残流、关 WS/HTTP、有界排空 file-store 追踪的异步写入），按结果返回退出码（0=clean，70–75 各自失败原因）。主进程等真实 exit 与端口释放并分类结果，只有 `clean` 才算正常退出；强杀是升级路径且单独标记；停止无法确认时禁止重启或启动第二后端。
- **搜索窗口门禁（P1-01）**：搜索窗口与主窗口共用就绪门禁与代次；代次变化时关闭旧搜索窗口、丢弃旧结果与待发送导航。

## 2. 数据路径（安装目录与用户数据分离）

| 内容 | 位置 |
| --- | --- |
| 安装目录 | 用户选择的目录（NSIS，默认 `%LOCALAPPDATA%\Programs`） |
| 用户数据根 | `%APPDATA%\My Learning Agent\`（`app.getPath("userData")`） |
| 配置 | `<userData>\config\config.json`（**后端**是唯一写者） |
| 学习数据 | `<userData>\data\`（`learner/`、`sessions/`、`l2/`、`l3/`） |
| 日志 | `<userData>\data\log\` |
| 技能 | `<userData>\skills\` |
| 主进程 UI 状态 | `<userData>\ui-state.json`（窗口位置、关闭偏好兜底） |
| 工作区 | `<userData>\workspace\`（沙箱运行）或 `Documents\My Learning Agent\` |

设计要点：

1. **配置单一写所有者**。`config.json` 由后端 `saveConfig` 写；主进程只读。关闭偏好在后端写入失败时落到 main 拥有的 `ui-state.json`，并记录被替换的配置值 `closeBehaviorBase`；当配置仍是首启的 `ask` 时回退值生效，设置页修改后以新配置为准。
2. **可变数据不进安装目录/ASAR**：密钥、资料、作答、会话、证据、sqlite、日志、配置都在 `userData`。
3. **卸载数据保留**：NSIS 配置 `deleteAppDataOnUninstall: false` —— 这是**设计/配置**，尚未在隔离环境验证。
4. **关键文件与真实写目录**：沙箱同时核对 `data/learner`、`data/l2`、`data/l3`、`data/log`、`data/sessions`、`config`、`skills`、`workspace` 与 `config/config.json`、`ui-state.json` 的真实路径与链接；L3 的 sqlite 数据库位于 `data/l3/memory.db`（同步写入）。

## 3. 测试隔离（P1）

事故背景见 [test-isolation-incident.md](./test-isolation-incident.md)。当前隔离机制（`electron/sandbox.js`，dry-run 与启动共用）：

- 环境变量 `INNO_DESKTOP_SANDBOX_ROOT`（批准根）、`INNO_DESKTOP_SANDBOX_USERDATA`、`INNO_DESKTOP_SANDBOX_DOCUMENTS`：**三者必填**，任一存在即进入守卫，缺一即拒绝启动；
- 路径形态：必须是绝对路径；拒绝相对路径、盘符相对（`C:foo`）、盘符根（`C:\`）、无盘符根路径（`/foo`）、UNC / 设备路径（`\\server`、`\\?\`、`\\.\`）、含 `..` 段、NUL 或非法字符；
- 目录属性：必须已存在、不是普通文件、`lstat` 不是符号链接、`realpath` 与自身一致（拒绝 symlink / junction / reparse point）；
- `userData` 与 `Documents` 必须 realpath 在 `ROOT` 内、彼此不同且不嵌套；不得与真实 profile（`homedir()`）、源码目录（`process.cwd()`）、安装目录（`dirname(process.execPath)`）、`appPath`、`resourcesPath` 重叠；
- 派生可写位置：`sessionData`、`temp`、`home`、`appData`、`localAppData`、`config`、`data`、`logs`、`sessions`、`skills`、`workspace` 全部落在 `ROOT` / `userData` 内，创建后再次 realpath 复核；
- Electron 侧：`app.setPath("userData"/"documents"/"sessionData"/"temp", …)` 后逐个回读比对，不一致即 `app.exit(1)`；`applySandboxEnvironment` 把主进程自身环境替换为白名单（删除操作员凭据 / 代理 / 路径变量，写入沙箱 `TEMP/TMP/HOME/USERPROFILE/APPDATA/LOCALAPPDATA/INIT_CWD`）；
- 后端子进程环境为白名单（PATH、SystemRoot、SystemDrive、windir、COMSPEC、PATHEXT + 沙箱指向的 TEMP/TMP/HOME/USERPROFILE/APPDATA/LOCALAPPDATA/INIT_CWD），不继承 API key 或代理凭据；
- 沙箱运行不探测旧数据家；`scripts/desktop-smoke.mjs` 只做 dry-run 校验。

限制（不得含糊）：环境变量重定向**不等于**注册表与快捷方式隔离。真实安装 / 卸载 / 重装必须在系统级隔离环境执行。
