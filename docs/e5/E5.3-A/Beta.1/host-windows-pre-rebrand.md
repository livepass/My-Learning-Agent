# LearnSpace Beta.1 — 宿主机 Windows 验收（重命名前 `0.8.0-alpha.6`）

> **环境边界声明**：本报告在当前**宿主机**（Windows 11 家庭中文版，x64，无 Windows Sandbox）上使用 `INNO_DESKTOP_SANDBOX_*` 隔离沙盒执行，**替代**独立干净虚拟机验收。本报告不宣称通过独立虚拟机验收。

- 被测安装包：`<workspace>/beta1-deps/dist-electron/My-Learning-Agent-Setup-0.8.0-alpha.6-x64.exe`（`165,673,941` 字节，SHA-256 `b0a60272264a5af3620c03ee8b4fee06a5c966485d61aa276189a806f932ad86`，未签名）
- 基线提交：`b6f05dc`（含 Stage B 依赖与许可修复）
- 沙盒根目录：`<workspace>/beta1-sbx-stagec/root`（`userdata`、`documents` 互不重叠；启动时 `cwd` 指向 `<workspace>/source` 以满足 `forbiddenRoots` 守卫）
- 原数据保护：`%APPDATA%\My Learning Agent` 与 `<workspace>/source/dist-electron` 均全程未改动

## 结果总表

| 编号 | 检查项 | 状态 | 实测证据 |
| --- | --- | --- | --- |
| B01 | 静默安装、元信息、未配置冷启动、许可文件 | **PASS** | `/S` 退出码 `0`（不自动启动）；卸载项 GUID `07fc62f6-4396-5e45-9e6e-1077ee916183`；安装路径 `%LOCALAPPDATA%\Programs\My Learning Agent`；桌面与开始菜单快捷方式均存在；已安装 `resources/LICENSE.txt`（`0f85ea6f...`）、`THIRD-PARTY-NOTICES.txt`（`f13ca0eb...`，`566,957` 字节）、`THIRD-PARTY-NOTICES.json`（`e4139e65...`，`279,322` 字节）与构建一致；父 Electron PID `12152`、子后端 PID `26792`，端口 `3000`，`/health` `{"status":"ok"}`，`/api/settings` `200`，`/api/courses` `200`；默认占位配置 `local` / `http://127.0.0.1:9/v1`；首启退出 `670ms`，端口释放，残留进程 `0` |
| B02 | 单实例锁 | **PASS** | 启动第二实例（同沙盒环境）立即退出码 `0`，进程数维持 `5 -> 5` |
| B03a | 端口 `127.0.0.1:3000`（仅 IPv4）占用回退 | **FAIL（真实缺陷，已转 Stage D 修复）** | `0.8.0-alpha.6` 的 `electron/main.js` `probePort(3000)` 调用 `probe.listen(port)` 未指定 `"127.0.0.1"`，在 Windows 上绑定 `[::]:3000` 时未与仅 IPv4 的 `127.0.0.1:3000` 监听器冲突，导致仍向子进程下发 `--port 3000` 并触发启动冲突 |
| B03b | 通配端口 `3000`（`[::]:3000`）占用回退 | **PASS** | 预占通配端口 `3000` 后自动回退至 `55486`，`/health` 返回 HTTP `200`，退出 `956ms`，`55486` 已释放且外部监听未受影响 |
| B04 | 3 次正常退出（`<10s`、无残留） | **PASS** | 沙盒 `ui-state.json` 设为 `closeBehavior: "quit"`，`CloseMainWindow()` 耗时 `1891ms` / `722ms` / `594ms`，残留进程均为 `0`，端口均释放 |
| B05 | 3 次冷启动就绪后 `0ms` 立即退出 | **PASS** | 就绪瞬间立即关闭主窗口，耗时 `689ms` / `768ms` / `711ms`，无超时，残留进程均为 `0`，端口均释放 |
| B06 | 崩溃/断电恢复专项 | **NOT RUN** | 本轮未执行强制断电/进程崩溃注入 |
| B07 | 离线长时稳定性与资源曲线 | **NOT RUN** | 本轮未执行长时压测 |
| B08 | 打包后课程上传、`lookup`、拒答、本地假模型严格校验 | **PASS（部分约束验证）** | 课程创建 `201`（`course_11a7ad36`），`变量.md` 上传 `201`；`lookup` `200`（`0` 次模型调用）；无命中 `lesson` `200`（`0` 次模型调用）；命中 `lesson` `200`（`1` 次假模型调用，因测试桩故意返回非协议结构而被服务端 fail-closed 拦截为 `status: "failed"`）；`questions/generate` 传入未知字段 `topic` 返回 `400`（`请求包含未知字段: topic`）。完整协议成功回环已在 Stage A `server.e53-kb-verification.test.ts` 与真模型抽检验证，并将在 Stage E 对 Beta.1 候选包补跑一次 |
| B09 | 覆盖安装、卸载保留数据、重装回读、最终卸载 | **PASS** | `/S` 覆盖安装后回读 `["StageC-Math","StageC-Math-Verified"]`（退出 `1015ms`）；静默卸载后可执行文件与注册表项移除、沙盒 `data/courses` 完整保留；二次重装后再次回读两门课程（退出 `996ms`）；最终静默卸载后安装目录、快捷方式及卸载项均已清理，残留进程 `0` |
| 独立 VM | 干净 Windows 虚拟机边界 | **NOT RUN** | 当前无 Windows Sandbox/VM，仅以宿主机沙盒替代 |

## 发现的缺陷与处置

- **B03a**：`electron/main.js` 的 `probePort(port)` 漏传 `"127.0.0.1"`，与 `apps/learning-agent/src/server.ts`（`server.listen(port, "127.0.0.1")`）及 `portIsFree()` 不一致。**处置**：将在 Stage D 修复 `probePort` 并补充单元测试，在 Stage E Beta.1 候选包上复验 B03a。
