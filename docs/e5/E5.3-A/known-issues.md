# E5.3-A 已知问题与风险

## 交付级状态

- 新候选（R2.2，0.8.0-alpha.2）由提交 `4fdf358` 构建并通过结构 / 依赖闭包校验（177,839,679 B，SHA256 `f4fb44a69b820d5d5c598fa7bd21caeb8705d51e5c040c755ffca884d68971fd`，`NotSigned`）；**真实安装 / 启动 / 退出 / 卸载未验收**。E5.3-A = PARTIAL，E5.3-B = NOT STARTED。
- 0.8.0-alpha.1 候选（`3a86fb76…`）保留归档于 `dist-electron/` 与 `dist-electron/history/0.8.0-alpha.1-3a86fb76/`；其真实安装运行暴露的默认工作区与错误文案问题已在 R2.2 修复（见 `R2.2/root-cause.md`）。
- 历史用户数据是否因早期脚本受损 = **UNKNOWN**（见 [test-isolation-incident.md](./test-isolation-incident.md)）；未访问真实数据作核实或恢复。
- 真实模型调用：0 次（含模型列表与密钥探测）。

## 1. 未证明的门禁

G09、G10、G15、G17–G22 全部 **NOT RUN**：实际安装、独立启动、单实例、业务数据持久化、L2/L3、模拟模型闭环、R2 桌面回归、真实退出无残留、卸载保留、重装恢复。原因：无系统级隔离的 Windows 环境授权（安全边界阻断）。

G11–G14、G16 为 **PARTIAL**：代码与模拟测试支持，缺运行时证据。

R2 / R2.1 补充门禁 S01–S10、S12–S13 为 PASS（见 acceptance-report.md §4.1）；R2.2 门禁 R22-G01–R22-G30 见 `R2.2/acceptance-report.md` 与 `R2.2/regression-report.md`；S11 与 R22-G31/G32（真实 Windows 生命周期 / alpha.1→alpha.2 升级）为 NOT RUN。

G26 为 **PARTIAL（待独立复核）**：分阶段提交与文档已就绪，是否完整由独立复核判定，不提前记 PASS。

## 2. 历史问题

- 历史退出观测 `quit1_ms=90044`、`processesAfterQuit1=5`、`portReleasedAfterQuit1=False` 的原因仍是 **UNKNOWN**；旧脚本已停用，未用本轮模拟测试冒充其根因或结论。
- 旧 `import.meta.resolve(spec, parent)` 检查在 Node 24.14 是假阳性（第二参被忽略，解析到根级 highlight.js）；R1 已改为 importer 目录 cwd 的真实 ESM 解析并加负向夹具，R2 沿用未改。
- 关闭凭据是每代独立的环境变量（仅父进程与子进程私有环境持有）；Electron 的 `/proc` 等价物不可用时，同一用户下的其他进程仍可能读取进程环境（操作系统级限制），不在本轮可解决范围内。
- R2 曾用全局 `fetch` 发送关闭请求；Node 24.14 Undici 自动附加 `Sec-Fetch-Mode: cors` 会被后端边界拒绝。R2.1 已改为 `node:http` 生产客户端（`electron/shutdown-client.js`），主进程与集成测试共用同一模块；`shutdown-client.d.ts` 为类型声明，不进入安装包。
- 排空只追踪 file-store 的异步变更操作；存储操作内部“读后写”之间的未追踪间隔不在排空集合内（服务关闭时 `server.close` 回调已保证在途 HTTP 处理结束）。L3 sqlite 为同步写。

## 3. 安装包

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 数字签名 | 未签名（NotSigned） | 无代码签名证书。Windows SmartScreen 可能拦截；不伪造签名、不承诺信誉 |
| SmartScreen | 未知 | 未签名包首次运行通常需用户手动「仍要运行」 |
| ASAR | 关闭 | 后端需真实文件路径加载 ESM 与原生资源；体积与文件数偏大 |
| 体积 | 169.6 MB | 主要来自 Electron 运行时与后端生产依赖 |
| 上游包内 `*.test.js` | 存在 | `node_modules` 中第三方包自带测试文件（如 `@llamaindex/liteparse`），未逐一裁剪 |

## 4. 构建告警（非运行时缺陷）

- `ELSPROBLEMS: invalid: xlsx@0.20.3 / rimraf@6.1.2`：npm 对 `file:` 依赖与 `overrides` 的元数据判定。后端不 import xlsx（仅前端打包用），未做无依据升级。
- `asar usage is disabled`：显式选择，见上。
- `duplicate dependency references`：多版本共存（如 `@codemirror/*`、`@types/react`），由 workspace 依赖树决定，不影响运行。
- `DEP0190 DeprecationWarning: Passing args to a child process with shell option true`：来自 electron-builder 依赖收集过程，未影响产物。

## 5. 已知设计边界

1. **沙箱只覆盖文件路径与进程环境变量**。环境变量重定向不等于注册表与快捷方式隔离；真实安装/卸载必须在系统级隔离环境。
2. **`%TEMP%`、源码目录、用户主目录都不能当沙箱根**。`%TEMP%` 位于用户主目录下，守卫会拒绝——这是刻意行为。
3. **沙箱要求显式 `ROOT`、`USERDATA`、`DOCUMENTS`**；其余可写位置由根派生。dry-run 与实际启动使用同一组校验函数。
4. **旧数据导入是复制，不是迁移**。只在新安装首启且用户点「导入」时发生；不覆盖同名文件；失败不影响源目录；沙箱运行不探测旧数据家。
5. **只有 `clean` 计为正常退出**：`shutdown-timeout` / `connections-force-closed` / `close-failed` / `drain-failed` / `cleanup-failed` / `duplicate-signal` / `exited-abnormal` / `shutdown-not-accepted` / `force-killed` / `kill-failed` / `port-still-listening` / `ownership-unknown` 都不计为 clean。看门狗触发时 `app.exit(1)`，日志明确标注。
- **L3 记忆使用 `node:sqlite` 同步写入**，不经过异步写入追踪；异步写入追踪覆盖 file-store 的异步 JSON/JSONL/文本/二进制/独占创建/改名/删除操作。
6. **模型未配置时不阻止进入应用**。首启配置指向 `http://127.0.0.1:9/v1`（discard 端口）与空 key，任何生成请求都本地失败，不会外发数据；课程、资料、历史记录仍可查看。
7. **`/health` 的 `runtime_token` / `pid` 仅作身份证明**（每代独立，不授权关闭）；**`/api/desktop/shutdown` 使用独立的每代关闭凭据**（`INNO_SHUTDOWN_TOKEN`，仅父子持有，不进健康响应/日志/URL/持久化），仅显式桌面模式启用，CLI / Web 部署 404。
8. **内容检查有盲区**：密钥模式扫描不覆盖 `node_modules`、二进制、>4 MB 文件与 `web/dist`。
9. **`deleteAppDataOnUninstall: false` 只是配置**，卸载后数据保留未经验证。

## 6. 离开本阶段前必须完成

在授权隔离环境完成 G09/G10/G15/G17–G22 验收，并把脱敏截图与命令输出补进 `docs/e5/E5.3-A/assets/`。在此之前不得宣称 PASS，也不得宣称「卸载保留数据」已获验证。
