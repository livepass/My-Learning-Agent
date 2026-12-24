# E5.3-A 数据持久化与安装生命周期

## 结论：**NOT RUN**

真实安装后的数据写入、重启保留、覆盖安装、卸载保留、重装恢复**均未执行**。本文件说明设计、代码位置，以及为什么不能以历史观察代替。

---

## 1. 设计（代码事实）

| 数据 | 位置 | 写所有者 |
| --- | --- | --- |
| 配置 | `<userData>\config\config.json` | 后端 `saveConfig`（主进程只读） |
| 关闭偏好兜底 | `<userData>\ui-state.json` | 主进程 |
| 窗口位置 | `<userData>\ui-state.json` | 主进程 |
| L1 画像 / 账本 | `<userData>\data\learner\` | 后端 learner store |
| 会话 / B2 记录 | `<userData>\data\sessions\`、`data\learning` 等 | 后端 record store |
| L2 / L3 索引 | `<userData>\data\l2\`、`data\l3\` | 后端索引所有者 |
| 日志 | `<userData>\data\log\` | 后端 logger |
| 技能 | `<userData>\skills\` | 后端 |
| 工作区 | `<userData>\workspace\`（沙箱）或 `Documents\My Learning Agent\` | 后端 |

`userData` 由 `app.getPath("userData")` 决定；产品名为 `My Learning Agent`（本轮补齐根 `package.json` 顶层 `productName`），因此目录稳定为 `%APPDATA%\My Learning Agent`。

安装目录只放程序；NSIS 配置 `deleteAppDataOnUninstall: false`（设计为卸载不删除 `%APPDATA%`，**未在隔离环境验证**）。

## 2. 配置单一写者

- `config.json`：后端写。主进程仅 `readConfigSafe()` 读取。
- `ui-state.json`：主进程写。后端不读它。
- 关闭偏好：正常路径经 `PUT /api/settings/close-behavior` 由后端持久化并回读确认；后端写入失败时写 `ui-state.json`，并记录 `closeBehaviorBase`（被替换的配置值），仅当 `config.json` 仍等于该值时回退值生效，设置页后续修改以新配置为准。两条路径不交叉写同一文件。
- 退出前写入：优雅关闭在退出前有界等待 file-store 追踪的异步写入 settle（课程 state.json、学习记录、会话 meta、L2 manifest 等）；未排空则以非 0 码退出（`drain-failed`），父进程记为非 clean。L3 sqlite 为同步写入。

## 3. 历史兼容

- 旧数据家 `~/.inno-agent`：仅在用户于打包版首启时点「导入」才复制（复制而非移动，同名不覆盖）。
- 沙箱运行时**不探测**旧数据家，也不继承操作者 env；config/data/logs/sessions/skills/workspace 全部由批准根 / 沙箱 userData 派生（见 desktop-architecture.md §3）。
- 本轮**未**对任何真实旧目录执行导入、迁移、恢复或清理。

## 4. 为什么历史的「数据保留」观察不算证据

旧脚本在未隔离环境运行，且 `e53-launch2.ps1` 会 `Remove-Item -Recurse -Force` 真实 `%APPDATA%\My Learning Agent`，再写 `e53-sentinel.json`。它产生的任何「重启后数据仍在」都可能是脚本自己造出来的，且真实数据是否曾受影响 = UNKNOWN。

## 5. 待验收矩阵（全部 NOT RUN）

| 编号 | 项 | 结论 |
| --- | --- | --- |
| E01 | 断网仍可打开应用 | NOT RUN |
| E02 | 数据目录可写 | NOT RUN |
| E03 | 中文用户名环境 | NOT RUN |
| E04 | 数据目录权限异常 | NOT RUN |
| E05 | 配置文件损坏的处理 | NOT RUN |
| E06 | 合成历史数据兼容 | NOT RUN |
| E07 | 同版本重新安装保留数据 | NOT RUN |
| E08 | 覆盖安装后数据完整 | NOT RUN |
| E09 | Windows 卸载 | NOT RUN |
| E10 | 卸载后学习数据仍保留 | NOT RUN |
| E11 | 重新安装后恢复数据 | NOT RUN |

执行要求：在隔离 VM / 测试账户中，用**正常界面**创建合成课程、Markdown 资料、会话与证据，记录 ID 与数量摘要；不得以 sentinel 文件、手工复制或预删程序目录伪造。
