# E5.3-A 安装与运行验收（真实 NSIS）

## 结论：**NOT RUN**

本轮**没有**执行任何真实安装、启动、卸载、重装。原因：当前账户被明确禁止实际启动/安装/卸载/重装桌面程序，直到具备另行授权的独立 Windows VM 或系统级隔离测试账户。

历史上出现的「exit 0 安装成功」「窗口出现」属于**未隔离环境**下的观察，**不能作为本轮源码的验收证据**：当时应用写的是操作者真实 `%APPDATA%`，且脚本后来被证实会递归删除该目录（见 [test-isolation-incident.md](./test-isolation-incident.md)）。

## 1. 已完成的静态/结构验证

| 项 | 结果 | 方式 |
| --- | --- | --- |
| 安装包存在且为有效 PE | PASS | `desktop:verify:win` 检查 MZ 头 |
| 安装包体积合理 | PASS | 177,839,679 B（169.6 MB，alpha.2；alpha.1 历史见 R2.2/build-manifest.md） |
| 运行文件齐全 | PASS | `electron/main.js`、`preload.cjs`、`apps/learning-agent/dist/server.js`、`web/dist/index.html`、`resources/icon.png` |
| 测试辅助与编译测试已排除 | PASS | 包内无 `desktop-test-doubles.ts`、`electron/tsconfig.json`、`apps/learning-agent/dist/**/*.test.*` |
| 无密钥 / 用户数据 / 开发目录 | PASS（有盲区） | 目录检查 + `sk-…` / `apiKey` 模式扫描；盲区见 acceptance-report §3 |
| 依赖闭包 | PASS | 23 个说明符解析到嵌套 `highlight.js@10.7.3`（根级 10.7.3 存在但未使用）+ 合成高亮 199 字节 |
| `/health` 含 `pid` 契约；`/api/desktop/shutdown` 已进入构建产物 | PASS | `apps/learning-agent/dist/server.js` 与包内副本已核验 |
| 关键包文件与源码 / dist SHA256 一致 | PASS | `main.js`、`sandbox.js`、`readiness.js`、`desktop-runtime.js`、`server.js`、`index.html` |
| SHA256 / 清单 | PASS | alpha.2 `f4fb44a6…`（alpha.1 `3a86fb76…` 已归档）、`build-manifest.json` |
| 数字签名 | NotSigned | 如实标记 |

构建来源：提交 `c6aa956`（含 `8e40450` 源码）；构建前已跟踪文件无差异，仅未跟踪 `.tmp_maas/`、`.tmp_repro/`（不打包）。上一候选 `40232daa` 存档于 `dist-electron/history/0.8.0-alpha.1-40232daa/`。

## 2. 未执行项（全部 NOT RUN）

- A 组 安装与启动 A01–A10
- B 组 进程与窗口 B01–B10（含端口占用、单实例、退出残留）
- C 组 本地业务能力 C01–C17（含无模型首屏、课程/资料/会话/证据、L2/L3）
- D 组 R2 核心回归 D01–D13（桌面界面操作）
- E 组 数据与安装生命周期 E01–E11（含卸载保留、重装恢复、断网）

原因统一：无隔离环境授权（安全边界阻断）。`docs/e5/E5.3-A/assets/` 为空 —— 没有真实窗口，就没有可留的脱敏截图。

## 3. 独立环境操作要求（下一步的执行前提）

1. **环境**：独立 Windows VM，或已证实系统级隔离的测试账户（注册表、快捷方式、`%APPDATA%`、`Program Files` 都不与操作者共享）。仅改安装目录或 `APPDATA` 环境变量**不算**隔离。
2. **安装**：EXE 放在仓库外，普通用户安装；分别测默认目录与含中文/空格的目录；先核对 `SHA256SUMS.txt` 与 `f4fb44a6…` 一致。另需在「Documents 正常」与「Documents 为盘符根/不可写」两类环境验收 R2.2 工作区回退。
3. **启动**：确认主窗口、后端归属（`/health` 的 `pid` 与本轮子进程一致且携带本次 `runtime_token`，且响应不含任何关闭凭据）、`/api/settings` 与 `/api/courses` 200、首屏无模型也可进入；未就绪时托盘 / 第二实例 / activate / Ctrl+K 只显示加载窗口，不恢复旧搜索窗口。
4. **单实例 / 端口**：重复双击只保留一个实例；3000 被隔离测试服务占用时回退且不连错服务。
5. **退出**：连续 3 次正常退出，各 < 10s；日志出现 `outcome=clean (clean)`；无残留进程、端口已释放（只按本轮 PID / 创建时间 / 父子关系判定）。另测有活动 SSE 流时退出（`connections-force-closed`）、无响应子进程（`force-killed` / `kill-failed`），均不得记为 clean。
6. **数据**：合成课程 / Markdown 资料 / 会话 / 证据，退出重启保留；同版本覆盖安装保留；卸载后安装目录移除而数据保留；重装恢复。
7. **记录**：保留脱敏截图与命令输出到 `assets/`。

在上述环境获得授权前，G09/G10/G15/G17–G22 保持 NOT RUN，E5.3-A 判定 PARTIAL。
