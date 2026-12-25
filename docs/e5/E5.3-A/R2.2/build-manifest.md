# E5.3-A-R2.2 0.8.0-alpha.2 构建清单

## 1. 构建来源

| 项 | 值 |
| --- | --- |
| 分支 | `feat/e53-a-windows-desktop-alpha` |
| 构建源码 commit | `4fdf358cb66476d4b08ca2fb7430fdca8e92f45a`（`build(desktop): bump Windows alpha to 0.8.0-alpha.2`） |
| 包含的源码提交 | `1d5589f` fix(desktop)、`ddb121e` fix(learning)、`7d3f0cd` test(desktop)、`4fdf358` build(desktop) |
| 构建前工作区状态 | 已跟踪文件无差异；仅未跟踪 `.tmp_maas/`、`.tmp_repro/`、`docs/e5/E5.3-A/R2.2/`（均不打包） |
| 构建开始（UTC） | 2026-12-25T03:56:30Z |
| 构建结束（UTC） | 2026-12-25T04:02:44Z |
| 安装包 mtime（UTC） | 2026-12-25T04:02:42.344Z |
| 校验时间（UTC） | 2026-12-25T04:02:55.574Z |
| 校验时 Git 状态（manifest） | `gitCommitAtVerification=4fdf358…`、`workingTreeDirtyAtVerification=true`（因未跟踪目录；字段明确为校验时状态，不冒充构建来源） |
| Node / npm | 24.14.0 / 11.9.0 |
| Electron / electron-builder | 42.3.0 / 26.8.1 |
| 目标 | win32 x64，NSIS |
| 版本 | 0.8.0-alpha.2（根 / 后端 / 前端 / lock 四处一致） |
| package-lock.json SHA256 | `3df8e05d2df5fbbef66972a898e486f31902d78356f8d21735ced71efc633eae` |

## 2. Alpha.2 安装包

| 项 | 值 |
| --- | --- |
| 绝对路径 | `D:\wo\code\My-Learning-Agent\dist-electron\My-Learning-Agent-Setup-0.8.0-alpha.2-x64.exe` |
| 字节数 | 177,839,679（169.6 MB） |
| SHA256 | `f4fb44a69b820d5d5c598fa7bd21caeb8705d51e5c040c755ffca884d68971fd` |
| 签名状态 | `NotSigned`（无证书，不伪造） |
| 清单 | `dist-electron/SHA256SUMS.txt`、`dist-electron/build-manifest.json` |
| 同目录产物 | `My-Learning-Agent-Setup-0.8.0-alpha.2-x64.exe.blockmap`、`latest.yml`、`win-unpacked/` |

## 3. 关键文件一致性（源码/构建产物 = 包内副本）

| 文件 | SHA256 | 一致 |
| --- | --- | --- |
| `electron/main.js` | `2aabd27f0a4ee635a64e7cbe68a9ffffdafe5d0ee85ed83dcb6e0ccdfdb4551f` | 是 |
| `electron/desktop-runtime.js` | `1f853b2573c74f78bcec991b6cbd9f5b7d5dabb93c20d258d33783a96cff495d` | 是 |
| `electron/sandbox.js` | `1a9a0ffbc30d847de15c2ddc193dcc1d7b1b16bb8593b6f86d8ac82cbdb08a10` | 是 |
| `electron/readiness.js` | `3926a6eaa24b497c3023f791eb449261235e65a8983b9631a8ba2f3332c7a55b` | 是 |
| `electron/shutdown-client.js` | `ab96ab819e6460fb8b2a45e4d732a7d51bdc25f6be17243cdbabbadb0347ef1c` | 是 |
| `electron/workspace-path.js`（本轮新增） | `eb765eb93b92d81f4e4be9e3293482182f68af2b2ae4361401d5d035fcf98642` | 是 |
| `apps/learning-agent/dist/server.js` | `c25db4152f35aaa1ab0a04ace54eeb554e8da6d129397552b0535c47ff52c521` | 是 |
| `apps/learning-agent/dist/runtime.js` | `ed6235688943df19009716ae10b53ee25fd09c7288c0af64ec72e7eddb0c9517` | 是 |
| `apps/learning-agent/dist/workspace/workspace-registry.js` | `45ac7cee827da85318cb511ca5192a0888a452f4c14b59edacd6f10e46e00053` | 是 |
| `apps/learning-agent/dist/storage/file-store.js` | `585cb80e00fdced24f0d9dfd8364bb1c8426bd6756c2cd4839b012c80e327563` | 是 |
| `apps/learning-agent/dist/utils/process-fallback.js` | `7d4db3620f9bd8f9bad87d4003017120bd429a3f0e0c9dbd7ac082d5b8eaa37b` | 是 |
| `apps/learning-agent/web/dist/index.html` | `84d1fc4e8140a130da8111ad7612c87909049223dd44d627fbec15b6299d841a` | 是 |

包内前端资源 `assets/index-Ct_wP7tQ.js` 包含新增的 `workspaceNotice` 文案。包内 `resources/app/package.json` 版本为 `0.8.0-alpha.2`；`resources/app/electron/` 含 `main.js`、`workspace-path.js`、`shutdown-client.js`、`readiness.js`、`sandbox.js` 等运行时文件，不含 `*.d.ts`、测试替身或 `tsconfig.json`；后端 dist 中 `*.test.*` 数量为 0。

## 4. 校验结果

- `npm run desktop:verify:win`：通过（EXE 有效 PE、运行文件齐全、无密钥/用户数据/开发目录、依赖闭包 OK）。
- `node scripts/desktop-depcheck.mjs`（由 verify 调用）：
  `dependency closure: OK — 23 highlight.js specifier(s) resolved from the packaged importer to nested highlight.js@10.7.3 (root highlight.js@10.7.3 present, not used); synthetic highlight 199 bytes`。沿用 R1 已验证方法，本轮未改动依赖。
- 密钥/内容扫描盲区：`desktop-verify-win.mjs` 仅扫描打包的 `electron/`、`apps/` 下 ≤4 MB 的 `js/cjs/mjs/json` 文本与两种模式；不扫描 `node_modules`（含上游自带 `*.test.js`）、二进制、>4 MB 文件、`web/dist` 与 `*.map`。不得宣称"绝对无秘密/个人数据"。

## 5. 历史版本归档（均保留，未覆盖/删除）

| 位置 | 文件 | 字节 | SHA256 |
| --- | --- | --- | --- |
| `dist-electron/`（根） | `My-Learning-Agent-Setup-0.8.0-alpha.1-x64.exe` | 177,828,984 | `3a86fb76cf80a4fc336dcf1ad3a19c7a9eaf8bfb05f81cd1e5c3b72a125abdf1` |
| `dist-electron/history/0.8.0-alpha.1-3a86fb76/` | 同上 + `SHA256SUMS.txt` + `build-manifest.json` | 177,828,984 | 同上（已校验副本哈希一致） |
| `dist-electron/history/0.8.0-alpha.1-40232daa/` | R2 候选 | 177,825,792 | `40232daa…` |
| `dist-electron/history/0.8.0-alpha.1-462b766c/` | R1 交付候选 | 177,820,376 | `462b766c…` |
| `dist-electron/history/0.8.0-alpha.1-e2ca6aac/` | R1 首次重建 | 178,343,448 | `e2ca6aac…` |
| `dist-electron/history/0.8.0-alpha.1-3387572d/` | R1 上一轮候选 | 178,331,451 | `3387572d…` |
| `dist-electron/history/0.8.0-alpha.1-ae14d562/` | 修复前旧包 | 178,325,000 | `ae14d562…` |
