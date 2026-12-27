# LearnSpace Beta.1（`0.8.0-beta.1`）候选构建与最终验收总表

- 分支：`prep/e53-a-host-learnspace`
- 候选源码提交：`f9e3146`（完整 SHA：`f9e314647b56c85bfa4c401da253f386cdf188f8`，干净工作树构建 `workingTreeDirtyAtVerification: false`）
- 本说明文件为候选构建后的验收记录提交，不修改已构建提交 `f9e3146` 的源码或产物
- 本轮未推送远端、未发布 GitHub Release

## 分项文档索引

- 回归分流与产品修复：[regression-triage.md](regression-triage.md)
- 课程知识库专项验证与真模型抽检：[kb-verification.md](kb-verification.md)
- 依赖升级、原生库与安装包许可完整性：[deps-and-licenses.md](deps-and-licenses.md)
- 宿主机 Windows 验收（重命名前 `0.8.0-alpha.6`）：[host-windows-pre-rebrand.md](host-windows-pre-rebrand.md)
- 正式身份统一与一次性校验迁移说明：[upgrade-notes.md](upgrade-notes.md)

## 1. 候选产物与身份

产物导出目录：`<workspace>/beta.1-f9e3146-artifacts/`（保留原 Alpha.3/4/5 于 `<workspace>/source/dist-electron/`，未覆盖）。

| 项目 | 实测值 |
| --- | --- |
| 安装包文件名 | `LearnSpace-Setup-0.8.0-beta.1-x64.exe` |
| 体积 | `165,677,709` 字节 |
| 安装包 SHA-256 | `c2d1edcbbeb459e65ac9ed103f46585f92299cde0f5ea7874b89d938ed945b8b` |
| `appId` / `AppUserModelId` | `com.learnspace.desktop` |
| 卸载项 GUID（`HKCU`） | `3ef91912-d5d7-58e8-a15c-867351656a76`（不同于 Alpha `07fc62f6-4396-5e45-9e6e-1077ee916183`） |
| 卸载项显示名 / 发布者 | `LearnSpace 0.8.0-beta.1` / `LearnSpace contributors` |
| 安装目录 / 数据目录 | `%LOCALAPPDATA%\Programs\LearnSpace` / `%APPDATA%\LearnSpace` |
| ASAR / unpacked 文件 | `20,231` 条目 / `103` 文件 |
| `package-lock.json` SHA-256 | `346e2a072aa8b96ba31e7fc3445aa22fe13f54619717caea7542e39958435e13` |
| 依赖闭包校验 | `dependency closure: OK`（23 个 `highlight.js` specifier 均解析至嵌套 `10.7.3`） |
| 数字签名 | `NotSigned`（内部 Beta.1 候选，Windows 可能弹出安全提示） |

NSIS 内部 7z 流直接提取比对（9/9 字节一致）：

| 路径 | SHA-256 |
| --- | --- |
| `LICENSE.electron.txt` | `5154e165bd6c2cc0cfbcd8916498c7abab0497923bafcd5cb07673fe8480087d` |
| `LICENSES.chromium.html` | `e3c8a6093358521d4512d68945e16338755e687619196e63948d46c9267537b6` |
| `resources/LICENSE.txt` | `0f85ea6f927238f72fdba58937d847dcb0b34ee5599437595216aba6217ca553` |
| `resources/THIRD-PARTY-NOTICES.txt` | `f13ca0eba1161b7d512f7603fa8509e1e3f2459958c7dbdefebac267daf7ed5f` |
| `resources/THIRD-PARTY-NOTICES.json` | `c4748be057464bb1e0c5eab4fad1a27beae8b63aed761f87c6ccff7ed0a561cb` |
| `resources/app.asar` | `a3c716c7a6ae8ef0041820f3b8fb85990b464eca623b68d7418ba0e338c6de55` |
| `resources/app.asar.unpacked/node_modules/@img/sharp-win32-x64/lib/libvips-42.dll` | `f8d356def73941668252347b825055310e99023ff77c7d3036e592d0771e1529` |
| `resources/app.asar.unpacked/node_modules/@img/sharp-win32-x64/lib/libvips-cpp-8.17.3.dll` | `f1b3c3eeea1b6a8292a69d78dd2cd1debacb9951cabdd9217a57e34137570cd1` |
| `resources/app.asar.unpacked/node_modules/@img/sharp-win32-x64/lib/sharp-win32-x64.node` | `afc813593f255968ddae8f1d66557e0f96484bb374606e4eb2267a7dbc7cb25a` |

## 2. 验收总表（分阶段独立计数）

| 阶段 | 命令 / 检查 | 状态 | 实测结果 |
| --- | --- | --- | --- |
| Stage A（`0289a1b`、`071fc58`、`2f9f2b8`） | 3 项产品回归修复 + 50 基准测试文件对齐 + `server.e53-kb-verification.test.ts` | **PASS** | 全量 `296 passed | 2 failed (298)`、`3696 passed | 4 failed | 4 skipped (3704)`；4 处并发超时单独重跑 `2/2` 文件、`33/33` 用例通过；KB 专项 HTTP 套件 `9 passed | 1 skipped` |
| Stage A3 真模型抽检 | `deepseek-v4.1-flash-1214`（13 次真实调用 + 3 次零调用拒答） | **PASS** | 数学 `变量` `5/5 ok`（`leak=false`）、Python `变量` `5/5 ok`（`leak=false`）、提示注入 `3/3 ok`（`leak=false`）、无命中/诱导查询 `3/3 empty`（0 调用） |
| Stage B（`b6f05dc`） | `npm ci` + 双运行时探针 + 15 项许可溯源修复 + 5 项防篡改负例 | **PASS**（原生库源码交付 **PARTIAL**） | `scripts/*.test.cjs` `12/12`；Node `24.14.0` 与 Electron `42.3.0` 探针均 `7/7`；5/5 篡改负例均退出 `1` 阻断；恢复后退出 `0` |
| Stage C（`844b5a4`） | 预重命名 `0.8.0-alpha.6` 宿主机沙盒验收 | **PARTIAL**（发现 **B03a** 缺陷） | B01/B02/B03b/B04/B05/B08/B09 通过；**B03a 失败**（`probePort` 漏传 `"127.0.0.1"`）；原目录 `93/93` 字节一致 |
| Stage D（`f9e3146`） | B03a 修复 + `0.8.0-beta.1` 身份统一 + 迁移模块（含真实 `CourseStore` 锁阻断与回读测试） | **PASS** | `tsc_exit=0`、`build_exit=0`、`scripts/*.test.cjs` `12/12`；全量 vitest **`300 passed (300)`**、**`3714 passed | 4 skipped (3718)`**（`575.45s`，零失败）；新增 `learnspace-migration.test.ts` **`12/12` 通过** |
| Stage E.1–E.2 候选构建 | 干净工作树 `beta1-candidate-f9e3146` 构建与 5 项防篡改负例 | **PASS** | `scripts/*.test.cjs` `12/12`；Node/Electron 探针 `7/7`；定向 vitest **`13 passed (13)`**、**`186 passed | 1 skipped (187)`**；`desktop:dist:win` 退出 `0`；5/5 篡改负例均退出 `1` 阻断，复验退出 `0` |
| Stage E.3 沙盒验收（`LearnSpace 0.8.0-beta.1`） | 身份、B01–B05（含 B03a 复验）、B09、打包 SSE KB 闭环、实进程锁阻断 | **PASS** | 新 GUID 与桌面/开始菜单快捷方式确认；B01/B02 PASS；**B03a PASS**（仅 IPv4 `127.0.0.1:3000` 占用回退至 `64618`，退出 `815ms` 释放）；B04 3× `797/665/787ms`；B05 3× `832/872/1608ms`；双课程 `lookup` 隔离（0 调用）、无命中 `empty`（0 调用）、数学/Python `lesson` 各 `ok`（1 citation，无跨课泄露，共 2 调用）；实进程 `My Learning Agent.exe` 持锁阻断迁移、退出后一次完成、二次幂等；B09 课程保留通过 |
| Stage E.4 真实宿主机升级迁移 | `%APPDATA%\My Learning Agent` -> `%APPDATA%\LearnSpace`（原生对话框正常确认） | **PASS** | 原生 `#32770` 弹窗“发现旧版 My Learning Agent 数据”点击“迁移旧版数据”；后端就绪，`/api/courses` `200`（`courses_count=2`）；脱敏 `learnspace-migration.json` 记录 `fileCount: 23`、`totalBytes: 423167`、`courses: 2`、`sessions: 2`、`l2Sources: 0`、`skills: 0`；二次正常启动不弹迁移窗且回读 `2` 门课程；原 `%APPDATA%\My Learning Agent` **`93/93` SHA-256 完全一致** |

## 3. 本轮修复的产品缺陷与防线

1. `apps/learning-agent/src/learning/question-service.ts`：前置 `sessionWritable()` 校验，避免归档会话误报 `course_changed`。
2. `apps/learning-agent/src/memory/l2/verified-passage.ts`：防护历史 manifest 缺少 `source.origin` 或 `rawPath` 导致的 `TypeError`。
3. `apps/learning-agent/src/server/routes/chat.ts`：拆分 `requireGeneralChatFields` 与 `verifyChatCourseMatch`（置于 `refusesChatWrite` 之后），恢复准确的生命周期状态码。
4. `scripts/third-party-notices.cjs` & `scripts/licenses/pins.json`：首次真机打包补齐 15 项依赖许可证据（`react-remove-scroll-bar` 精确升至 `2.3.9`、双许可 `MPL-2.0 OR Apache-2.0` 严格校验、`reviewed` 绑定 `version` + `integrity`）。
5. `electron/main.js` `probePort`：显式绑定 `"127.0.0.1"`，修复 Windows 双栈探针漏检仅 IPv4 `127.0.0.1:3000` 冲突导致启动失败的真实缺陷（Stage C B03a 发现 -> Stage E B03a 复验通过）。
6. `electron/learnspace-migration.js`：只读（`O_RDONLY`）进程/锁检查、防符号链接/联接点/重叠/双非空冲突、白名单复制、SHA-256 + 领域回读校验、`migration-journal.json` 原子提交与崩溃恢复、脱敏 `learnspace-migration.json`。

## 4. `PARTIAL` / `NOT RUN` 边界与技术债

- **独立 Windows 虚拟机（VM）边界**：`NOT RUN`。本机为 Windows 11 家庭中文版（无 Windows Sandbox/VM），所有桌面验收均为**宿主机验收替代**。
- **B06（崩溃/断电恢复专项）与 B07（离线长时稳定性）**：`NOT RUN`。
- **`@img/sharp-win32-x64@0.34.5` 原生库源码交付**：`PARTIAL`（详见 [deps-and-licenses.md](deps-and-licenses.md)；LGPLv3 / MPL-2.0 组件仅随包附带通用许可全文与版本清单，未附对应源码包或重链接说明；`libnsgif` 在 `README.md` 列出但 `versions.json` 未列版本号）。
- **代码签名与 SmartScreen**：安装包为 `NotSigned`（内部候选）。
- **保留的技术债（内部标识）**：npm 包名 `my-learning-agent`、`my-learning-agent-web`、环境变量前缀 `INNO_*`、桥接对象 `window.innoDesktop`、前端偏好键 `inno.theme` / `inno.locale` 及上游 MIT `LICENSE` 原文。
- **真实旧版卸载**：本机 `%APPDATA%\LearnSpace` 已迁移并验证可用，旧版目录 `%APPDATA%\My Learning Agent`（`93/93` 字节未变）及只读备份均原样保留；若机器其他位置安装过旧版 `My Learning Agent`，请在确认新版课程完整后手动卸载。
