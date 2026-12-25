# E5.3-A 生命周期与退出验收

## 结论：**真实运行 NOT RUN（受安全边界阻断）+ 模拟与进程内测试完成**

真实启动 / 退出 / 单实例 / 端口冲突的运行时验收**未执行**（当前账户禁止启动打包程序，无授权隔离环境）。本文件记录：历史故障的真实证据、本轮代码修复、以及可在不启动桌面应用的前提下验证的测试。

---

## 1. 历史故障（已报告事实）

| 观测 | 值 | 来源 |
| --- | --- | --- |
| 退出耗时 | `quit1_ms=90044`（90 秒超时） | 旧脚本 `e53-launch2.ps1`，未隔离环境 |
| 退出后进程 | `processesAfterQuit1=5` | 同上 |
| 端口释放 | `portReleasedAfterQuit1=False` | 同上 |

**根因未定**：旧脚本吞掉了关闭偏好设置失败、可能仍停在 `ask` 弹窗、`CloseMainWindow` 返回值未核实、进程归属不明、脚本按进程名结束进程。该脚本已停用（见 [test-isolation-incident.md](./test-isolation-incident.md)）。本轮未提高任何 kill 超时来"修复"历史 90 秒现象；历史故障保持 **FAILED / UNKNOWN**。

## 2. 本轮代码修复（逐项）

### 2.1 就绪门禁统一（P2 + P1-01）

- 所有打开/恢复主窗口与搜索窗口的路径（启动完成、托盘点击与菜单、`second-instance`、`activate`、`Ctrl+K`、`inno-open-search-window`、`inno-search-open-result`）统一经过 `isBackendReadyNow()`；未就绪只显示加载窗口，不加载 localhost，也不恢复已有旧窗口。
- readiness 带启动代次 `generation`、端口、pid；spawn / 退出 / 重启 / 退出应用立即失效旧代次；探测前后与 `loadURL` 前再次核对代次、子进程引用、pid、`exitCode`/`signalCode`、端口；旧代次延迟响应被忽略。
- 搜索窗口记录所属代次；代次变化时关闭旧搜索窗口并清除待发送导航；旧代次搜索结果被丢弃；新窗口只在新代次就绪后指向新端口。
- 重启：销毁旧主窗口（`tearingDownForRestart` 标记，不触发退出）并关闭旧搜索窗口，加载窗口等待新代次就绪后在新端口打开。
- 探测抛错立即失败并弹窗，不再空转 60 秒。

### 2.2 关闭授权分离（P0-01）

- `/health` / `/api/health` 只返回 `pid` 与**身份 token**（`INNO_RUNTIME_TOKEN`，每代独立），用于父进程证明监听者归属；它**不授权**关闭。
- 关闭请求使用独立的**私有关闭凭据**（`INNO_SHUTDOWN_TOKEN`，每代独立，仅父进程与子进程私有环境持有），以 `x-inno-shutdown-token` 提交；从不出现在健康响应、日志、URL、renderer、preload、持久化、诊断或报告中。
- 关闭路由仅显式桌面模式（`INNO_DESKTOP=1` + 关闭凭据）启用；CLI / Web 部署 404。校验 `Host == 127.0.0.1:<端口>`、无 `Origin`、无 `Sec-Fetch-*`、回环对端；重复合法请求幂等。
- 旧代次凭据在新子进程上被拒绝（每代重新生成）。

### 2.3 退出真实性（P0-02 / R2.1）

Windows 上 `child.kill()` 直接终止进程，**不是**优雅退出。现在：

1. 主进程通过生产关闭客户端 `electron/shutdown-client.js`（`node:http`，**不使用全局 `fetch`**——Node 24.14 Undici 会自动添加 `Sec-Fetch-Mode: cors`，被后端边界拒绝）执行：`GET /health` 核对 `pid` 与身份 token；不符或不可达则不发送关闭请求（`ownership-unknown`）。客户端只连接 `127.0.0.1` 与已确认端口，不跟随重定向、不继承代理/认证，凭据只在 `x-inno-shutdown-token` 头。发送前与健康检查后各核对一次目标（子进程引用、PID、端口、凭据代次、存活）。
2. 归属确认后带私有关闭凭据 `POST /api/desktop/shutdown`，必须得到 202 且 `{ok:true, shuttingDown:true}`；否则为 `shutdown-not-accepted`。后端复用 `createGracefulShutdownHandler`：停止接受新连接、立即关闭空闲连接、宽限后切断残留连接、关闭 HTTP/WS、等待 `drainPendingAsyncWrites`（课程 / 学习记录 / 会话 / L2 manifest 等异步写入 settle；**排空窗口内任何写入失败**均使排空失败），按结果选择退出码。
3. 主进程等待真实 `exit` 与端口释放，按退出码与端口释放分类：

| outcome | 条件（退出码） | 是否 clean |
| --- | --- | --- |
| `clean` | 0，无信号，端口已释放；后端完成正常关闭、清理与写入排空 | 是 |
| `shutdown-timeout` | 70：后端内部超时（未在界内完成） | 否 |
| `connections-force-closed` | 71：宽限后被迫切断残留连接（如活动 SSE） | 否 |
| `close-failed` | 72：关闭监听/回调报错 | 否 |
| `drain-failed` | 73：异步写入未在期限内 settle 或排空抛错 | 否 |
| `cleanup-failed` | 74：同步清理抛错 | 否 |
| `duplicate-signal` | 75：关闭进行中又收到重复信号 | 否 |
| `exited-abnormal` | 其他非 0 退出码或信号终止 | 否 |
| `shutdown-not-accepted` | 已证明归属，但子进程未接受/未确认关闭请求（404、未确认 202、超时、3xx、连接中断） | 否 |
| `force-killed` | 父进程宽限超时 → `SIGKILL` → 确认退出且端口释放（即使随后退出码为 0 也不 clean） | 否 |
| `kill-failed` | 强杀后仍未退出；看门狗保持武装，最终 `app.exit(1)` | 否 |
| `port-still-listening` | 进程已退出但端口仍被占用 | 否 |
| `ownership-unknown` | 无法证明监听者归属，仅终止自己持有的子进程句柄 | 否 |
| `not-running` | 没有子进程或已退出 | 否（未发生停止） |

- 后端 `exit(code)` 同时设置 `process.exitCode`，避免事件循环自然退出把非 0 码变成 0；关闭期间的强制退出定时器与排空截止定时器保持引用，结论确定前进程不会以默认 0 提前退出。
- 排空结果 `{ok, remaining, failures, timedOut}`：仅当无进行中写入且本次排空窗口内无写入拒绝时为 `ok:true`；排空开始前已处理的历史失败不污染后续退出；失败写入重试成功后新的排空为 `ok:true`。
- 重复 / 并发 `before-quit` 共用一次停止尝试；`kill-failed` / `stop-error` 时不重启、不启动第二个后端（`startServer` 在旧子进程仍存活时拒绝启动）。
- 看门狗：`app.exit(1)` 并打印 `WATCHDOG forced exit … NOT a clean exit`。
- 正常退出目标 <10 秒，不计强杀 / 看门狗。

### 2.4 关闭偏好

`rememberCloseBehavior` 正常路径仍由后端 `PUT /api/settings/close-behavior` 持久化并回读 `config.json` 确认；失败时写主进程拥有的 `ui-state.json`，同时记录被替换的配置值 `closeBehaviorBase`。`readCloseBehavior` 规则：

- `ui-state.closeBehavior` 仅在 `config.ui.closeBehavior` 仍等于 `closeBehaviorBase`（缺省视为 `ask`）时生效 → 首启写入的 `ask` 不再遮蔽保存失败的 `quit` / `hide`；
- 设置页之后修改了 config → 以新配置为准；
- 主进程仍不写 `config.json`，不存在并行 config 写入。

### 2.5 启动期关闭不再自杀

`window-all-closed` 在「尚未开过主窗口 / 正在启动 / 启动失败对话框打开中 / 正在为重启拆除主窗口」时直接返回。

## 3. 已执行的验证（模拟与进程内，不是桌面运行）

| 项 | 结论 | 证据 |
| --- | --- | --- |
| 正常启动 → 就绪 → 开窗（模拟 Electron + 合成子进程） | PASS | `electron/bootstrap.test.ts` |
| 未就绪时托盘 / 第二实例 / activate / Ctrl+K 不开主窗口或搜索窗口 | PASS | 同上 |
| 端口冲突回退并探测回退端口 | PASS | 同上 |
| 探测中退出 / 延迟旧响应 / 重启换端口 / pid 不匹配 / 探测抛错不重试 | PASS | 同上 |
| 退出结果分类与幂等（fake timers；70–75 均非 clean；超时后 0 退出仍 force-killed；请求被拒 `shutdown-not-accepted` 非 clean） | PASS | 同上；`electron/readiness.test.ts`；`process-fallback.test.ts` 18 例 |
| 生产关闭客户端协议（node:http、无浏览器头、目标变化不发凭据、超时/重定向/未确认失败） | PASS | `electron/shutdown-client.test.ts` 10 例；`server.desktop-shutdown.test.ts` 6 例 |
| 搜索窗口重启 / 旧结果跨代 / 停止失败不重启 | PASS | `bootstrap.test.ts` |
| 关闭授权（身份/凭据分离、边界校验、旧代次拒绝、非桌面不可用、合法请求退出 0 并释放端口） | PASS | `server.desktop-shutdown.test.ts` 6 例 |
| 异步待写入追踪与排空（含排空期间失败、快照后新增失败、历史失败不污染、超时只结算一次、真实失败重试、真实所有者并发排空与回读） | PASS | `pending-writes.test.ts` 11 例；`server.desktop-shutdown.test.ts` 课程落盘复核 |
| 关闭偏好优先级 | PASS | `electron/desktop-runtime.test.ts` |
| 既有 IPC / 窗口行为未回归 | PASS | `electron/main.test.ts` |
| 类型检查（含 checkJs） | PASS | 0 错误 |

## 4. 未执行（NOT RUN）

- 真实 3 次正常退出，各自 < 10s，无残留进程、端口已释放；
- `ask` 确认 / `hide` 隐藏与托盘恢复 / `quit` 完全退出；
- 启动中退出、重复退出、无响应子进程、强杀失败、活动 SSE 流时退出（真实进程）；
- 单实例（第二次双击聚焦）、3000 被占用时回退（真实进程）。

上述必须在隔离环境执行，且必须按**本轮 PID / 创建时间 / 父子关系**判定归属，不得按进程名。`kill`、`app.exit` 或超时都不计为通过。历史 90 秒故障原因仍为 **UNKNOWN**。
