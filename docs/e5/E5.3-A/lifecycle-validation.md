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

### 2.1 就绪门禁统一（P2）

- 所有打开主窗口的路径（启动完成、托盘点击与菜单、`second-instance`、`activate`、搜索入口）统一经过 `showMainWindow` → `isBackendReadyNow()`；未就绪只显示加载窗口，不加载 localhost。
- readiness 带启动代次 `generation`、端口、pid；spawn / 退出 / 重启 / 退出应用立即失效旧代次；探测前后与 `loadURL` 前再次核对代次、子进程引用、pid、`exitCode`/`signalCode`、端口；旧代次延迟响应被忽略。
- 重启：销毁旧主窗口（`tearingDownForRestart` 标记，不触发退出），加载窗口等待新代次就绪后在新端口打开。
- 探测抛错立即失败并弹窗，不再空转 60 秒。

### 2.2 优雅退出（P3）

Windows 上 `child.kill()` 直接终止进程，**不是**优雅退出，旧实现把它当 `exited` 记录是错误的。现在：

1. 主进程 `GET /health` 核对 `pid` 与本次 `runtime_token`；不符或不可达则**不向该监听者发送关闭请求**（`ownership-unknown`）。
2. 归属确认后 `POST /api/desktop/shutdown`（`x-inno-runtime-token`）；后端仅在令牌匹配时复用 `createGracefulShutdownHandler`：停止接受新连接、立即关闭空闲连接、500 ms 后切断残留连接、关闭 HTTP/WS、`exit(0)`。无令牌部署该路径为 404。
3. 等待真实 `exit` 事件与端口释放，区分结果：

| outcome | 条件 | 是否 clean |
| --- | --- | --- |
| `clean` | 优雅请求被接受、退出码 0、无信号、端口已释放 | 是 |
| `exited-abnormal` | 已退出但退出码非 0 或带信号 | 否 |
| `force-killed` | 宽限 4 s 内未退出 → `SIGKILL` → 确认退出且端口释放 | 否 |
| `kill-failed` | 强杀后仍未退出；看门狗保持武装，最终 `app.exit(1)` | 否 |
| `port-still-listening` | 进程已退出但端口仍被占用 | 否 |
| `ownership-unknown` | 无法证明监听者归属，仅终止自己持有的子进程句柄 | 否 |
| `not-running` | 没有子进程或已退出 | 否（未发生停止） |

- 强杀后仍等待实际退出；端口仍占用不会记为成功。
- 重复 / 并发 `before-quit` 共用一次停止尝试（`quitShutdown` + `stopInFlight`）；启动中退出与探测中退出由代次失效收敛。
- 看门狗：`app.exit(1)` 并打印 `WATCHDOG forced exit … NOT a clean exit`；`kill-failed` 时不再清除看门狗。

### 2.3 关闭偏好

`rememberCloseBehavior` 正常路径仍由后端 `PUT /api/settings/close-behavior` 持久化并回读 `config.json` 确认；失败时写主进程拥有的 `ui-state.json`，同时记录被替换的配置值 `closeBehaviorBase`。`readCloseBehavior` 规则：

- `ui-state.closeBehavior` 仅在 `config.ui.closeBehavior` 仍等于 `closeBehaviorBase`（缺省视为 `ask`）时生效 → 首启写入的 `ask` 不再遮蔽保存失败的 `quit` / `hide`；
- 设置页之后修改了 config → 以新配置为准；
- 主进程仍不写 `config.json`，不存在并行 config 写入。

### 2.4 启动期关闭不再自杀

`window-all-closed` 在「尚未开过主窗口 / 正在启动 / 启动失败对话框打开中 / 正在为重启拆除主窗口」时直接返回。

## 3. 已执行的验证（模拟与进程内，不是桌面运行）

| 项 | 结论 | 证据 |
| --- | --- | --- |
| 正常启动 → 就绪 → 开窗（模拟 Electron + 合成子进程） | PASS | `electron/bootstrap.test.ts` |
| 未就绪时托盘 / 第二实例 / activate 不开主窗口 | PASS | 同上 |
| 端口冲突回退并探测回退端口 | PASS | 同上 |
| 探测中退出 / 延迟旧响应 / 重启换端口 / pid 不匹配 / 探测抛错不重试 | PASS | 同上 |
| 退出结果分类与幂等（fake timers） | PASS | 同上 |
| 关闭偏好优先级 | PASS | `electron/desktop-runtime.test.ts` |
| 后端令牌校验的关闭路由（真实子进程 + 临时 home，进程内测试） | PASS | `server.desktop-shutdown.test.ts`：202 → 退出码 0 → 端口释放；错误/缺失令牌 404 且进程存活 |
| 优雅关闭处理器的连接收尾 | PASS | `process-fallback.test.ts` 10 例 |
| 既有 IPC / 窗口行为未回归 | PASS | `electron/main.test.ts` |
| 类型检查（含 checkJs） | PASS | 0 错误 |

## 4. 未执行（NOT RUN）

- 真实 3 次正常退出，各自 < 10s，无残留进程、端口已释放；
- `ask` 确认 / `hide` 隐藏与托盘恢复 / `quit` 完全退出；
- 启动中退出、重复退出、无响应子进程、强杀失败（真实进程）；
- 单实例（第二次双击聚焦）、3000 被占用时回退（真实进程）。

上述必须在隔离环境执行，且必须按**本轮 PID / 创建时间 / 父子关系**判定归属，不得按进程名。`kill`、`app.exit` 或超时都不计为通过。历史 90 秒故障原因仍为 **UNKNOWN**。
