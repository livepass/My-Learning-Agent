# E5.3-A-R1 隔离事故登记：验收脚本触碰真实用户目录

状态：**脚本已停用；真实学习数据是否丢失 = UNKNOWN**
登记时间：2026-12-24；R1 更正：2026-12-25
发现者：独立复核

R1 更正说明：上一版把「真实旧目录未受影响」写成了结论，并声称 `scripts/desktop-smoke.mjs` 已存在。两者都没有证据，本版按事实改写。

---

## 1. 结论先行

本阶段早期编写的 6 个 PowerShell 验收脚本中，两个把**真实用户数据目录**当作测试沙箱：

- `e53-launch.ps1`
- `e53-launch2.ps1`

另有三个在「安装到仓库内隔离目录」之后**启动被测应用，而应用自身写真实 `%APPDATA%`**，并按进程名强杀：

- `e53-install.ps1`、`e53-install2.ps1`、`install-test.ps1`

一个只做启动诊断（`e53-diag.ps1`），同样落真实 `%APPDATA%`。

6 个脚本已全部改名停用（后缀 `.DANGEROUS-DISABLED.txt`），原文保留作证据，**不得执行或稍改后复用**。

---

## 2. 危险位置（逐条）

### 2.1 `e53-launch2.ps1`（最严重）

| 行 | 代码 | 危害 |
| --- | --- | --- |
| 4 | `$appHome = Join-Path $env:APPDATA "My Learning Agent"` | 把生产数据目录当作测试沙箱根 |
| 5 | `$configPath = Join-Path $appHome "config\config.json"` | 指向真实配置 |
| 62 | `Get-Process -Name "My Learning Agent" \| Stop-Process -Force` | 按**进程名**强杀，无法区分归属 |
| 64 | `if (Test-Path $appHome) { Remove-Item -Recurse -Force $appHome }` | **递归删除真实数据目录** |
| 65 | `New-Item -Force -Path (Join-Path $appHome "data")` | 在真实目录造空 `data/`，使状态看起来「已配置过」 |
| 138-139 | `Set-Content ... "$appHome\data\learner\e53-sentinel.json"` | 往真实学习目录写测试标记 |
| 47 | `Invoke-RestMethod -Method Put ... /api/settings/close-behavior` | 可能改到真实安装的配置 |

### 2.2 `e53-launch.ps1`

第 4 行把 PowerShell **只读自动变量** `$home` 当沙箱根，赋值失败但 `$ErrorActionPreference = "Continue"`，脚本继续执行到后续 `Remove-Item` 分支；同样按进程名杀进程、递归删除、写 sentinel。

### 2.3 `e53-install.ps1` / `e53-install2.ps1` / `install-test.ps1`

- 安装目标为仓库内 `.tmp_repro\install-test`（这部分隔离）；
- 但启动被测应用后，应用按 `app.getPath("userData")` 写**真实** `%APPDATA%` —— 安装隔离，**运行不隔离**；
- 均先 `Stop-Process -Name "My Learning Agent"` 再安装，属按名称强杀。

### 2.4 `e53-diag.ps1`

直接启动 `dist-electron\win-unpacked\My Learning Agent.exe`，同样落真实 `%APPDATA%`；设置 `ELECTRON_ENABLE_LOGGING` 并把 stderr 写入仓库内 `.tmp_repro`（这一步本身无害，且正是它定位出启动崩溃 `ERR_PACKAGE_PATH_NOT_EXPORTED`）。

---

## 3. 已发生的事（已报告事实）

1. `e53-launch2.ps1` 实际执行过，且**走到了第 64 行**：输出包含 `appHome=C:\Users\<user>\AppData\Roaming\My Learning Agent`、`configExistsBeforeLaunch=False`，随后 `configCreated=True`，说明对该目录执行了 `Remove-Item -Recurse -Force` 再重建。
2. 同一脚本往该目录 `data\learner\` 写入过 `e53-sentinel.json`（`sentinelWritten=True`）。
3. 脚本按**进程名**强杀过 `My Learning Agent` 进程。
4. 历史上出现过 `quit1_ms=90044`、`processesAfterQuit1=5`：90 秒超时且进程仍在。

## 4. UNKNOWN（未核实，且本阶段禁止核实）

1. 被删除的 `%APPDATA%\My Learning Agent` 在删除前是否已有**真实学习数据**。删除前一次列举只见空 `data/`，但这是推断，不是证据。
2. 旧数据家 `~/.inno-agent` 是否曾被任何脚本或应用读取/探测。
3. 真实注册表项与桌面/开始菜单快捷方式是否被修改。
4. 按名称强杀时，是否终止了操作者自己启动的其他同名实例。
5. 历史 90 秒退出超时的根因（旧脚本吞掉设置失败、可能停在 `ask` 弹窗、`CloseMainWindow` 结果未核实、进程归属不明）。

按本阶段要求，以上均**不做**访问真实数据的核实或恢复。

---

## 5. 处置与本轮措施

| 动作 | 状态 |
| --- | --- |
| 6 个脚本改名停用（保留原文） | 已完成 |
| 沙箱守卫 `electron/sandbox.js`：强制批准根、realpath 核验、回读 | 已完成（12 例单测） |
| 主进程沙箱接入：`app.setPath` 后回读校验，越界即 `app.exit(1)` | 已完成 |
| 沙箱运行禁止探测旧数据家、禁止继承操作员凭据环境 | 已完成 |
| 后端就绪改为「归属式」判定（token + pid + settings/courses 结构） | 已完成（13 例单测） |
| 真实 NSIS 安装/卸载/重装 | **NOT RUN**：本账户无独立 VM / 测试账户授权 |
| 核实真实数据是否丢失 | **不做**（本阶段禁止访问真实数据） |

## 6. 后续硬约束（已落地为代码或文档）

1. 启动被测应用的测试必须在**首次路径解析之前**设置 `INNO_DESKTOP_SANDBOX_ROOT` 与 `INNO_DESKTOP_SANDBOX_USERDATA`，并校验 `app.getPath("userData")` 回读落在批准根内。
2. 相对路径、盘符相对、UNC/设备路径、junction/symlink/reparse、与真实用户目录/源码/安装目录重叠 —— 一律拒绝启动。
3. 禁止按进程名杀进程；只能操作本轮记录并核实过归属的 PID。
4. 禁止对任何 `%APPDATA%` 下的真实目录做递归删除。
5. 环境变量重定向**不等于**注册表与快捷方式隔离；真实安装/卸载必须在系统级隔离环境执行。
