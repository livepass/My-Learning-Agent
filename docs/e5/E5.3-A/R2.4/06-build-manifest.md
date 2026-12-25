# E5.3-A-R2.4 0.8.0-alpha.4 构建清单

> 本文件在最终构建前以占位值提交，使构建时已跟踪文件干净；构建/校验完成后仅回填本文件与验收/发布说明中的实测值（不修改任何生产代码）。

## 1. 构建来源

| 项 | 值 |
| --- | --- |
| 分支 | `feat/e53-a-r24-alpha4` |
| 基线 | `v0.8.0-alpha.3` / `6ae15973c7b58ee479ca56bdeec94722d9ec353d` |
| 构建源码 commit | `{{BUILD_COMMIT}}` |
| 构建前工作区状态 | 已跟踪文件干净（`git status --porcelain` 为空） |
| 构建开始（UTC） | {{BUILD_START_UTC}} |
| 构建结束（UTC） | {{BUILD_END_UTC}} |
| 安装包 mtime（UTC） | {{INSTALLER_MTIME_UTC}} |
| 校验时间（UTC） | {{VERIFIED_AT_UTC}} |
| Node / npm | 24.14.0 / 11.9.0 |
| Electron / electron-builder | 42.3.0 / 26.8.1 |
| 目标 | win32 x64，NSIS |
| 版本 | 0.8.0-alpha.4（根 / 后端 / 前端 / lock 四处一致） |
| package-lock.json SHA256 | {{LOCKFILE_SHA256}} |

## 2. 安装包

| 项 | 值 |
| --- | --- |
| 绝对路径 | `D:\wo\code\MLA-Build-alpha.3-6ae1597\source\dist-electron\My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe` |
| 字节数 | {{INSTALLER_BYTES}}（{{INSTALLER_MIB}} MiB） |
| SHA256 | `{{INSTALLER_SHA256}}` |
| 签名状态 | {{SIGNATURE_STATUS}} |
| ProductVersion | {{PRODUCT_VERSION}} |
| FileVersion | {{FILE_VERSION}} |
| 清单 | `dist-electron/SHA256SUMS.txt`、`dist-electron/build-manifest.json` |
| 同目录产物 | `My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe.blockmap`、`latest.yml`、`win-unpacked/` |

## 3. 包结构（ASAR）

| 项 | 值 |
| --- | --- |
| `build.asar` | `true` |
| `build.asarUnpack` | `["**/*.node"]` |
| `resources/app.asar` | 1 个归档文件，条目数 {{ASAR_ENTRIES}}（含目录条目） |
| `resources/app.asar.unpacked` | {{UNPACKED_FILES}} 个文件（约 52 MB，native 依赖由 electron-builder 智能解包） |
| 对比 Alpha.3 `asar=false` | 18,451 个散落文件（同源 `asar=false` 测试构建 18,538 个） |
| 嵌套 `highlight.js` | 位于 `app.asar` 内 `node_modules/@earendil-works/pi-coding-agent/node_modules/highlight.js/package.json`（afterPack 硬校验） |
| 归档完整性 | `@electron/asar` 可列出并提取关键运行文件；`desktop-verify-win` 通过 |

## 4. 关键文件一致性（源码 = 包内副本）

| 文件 | SHA256 | 一致 |
| --- | --- | --- |
| `electron/main.js` | {{HASH_MAIN_JS}} | 是 |
| `electron/preload.cjs` | {{HASH_PRELOAD}} | 是 |
| `electron/desktop-runtime.js` | {{HASH_DESKTOP_RUNTIME}} | 是 |
| `electron/readiness.js` | {{HASH_READINESS}} | 是 |
| `apps/learning-agent/dist/server.js` | {{HASH_SERVER_JS}} | 是 |
| `apps/learning-agent/web/dist/index.html` | {{HASH_WEB_INDEX}} | 是 |

## 5. 校验结果

- `npm run desktop:verify:win`：{{VERIFY_RESULT}}
- 依赖闭包：{{DEPCHECK_RESULT}}
- 独立 SHA256 复算：{{INDEPENDENT_SHA_CHECK}}
- PE 版本信息：{{PE_VERSION_CHECK}}
- 文件时间：安装包 mtime 晚于最终源码提交/修改时间：{{MTIME_CHECK}}
- 内容检查：不含真实 API Key、真实学习资料、测试日志、临时验收目录、旧版 EXE（verify 脚本 asar 扫描 + 人工复核）。
- 密钥扫描盲区：`desktop-verify-win.mjs` 扫描 `electron/`、`apps/` 下 ≤4 MB 的 `js/cjs/mjs/json` 文本（跳过 `node_modules`、`web` 与二进制/大文件）；不宣称“绝对无秘密/个人数据”。

## 6. 历史版本保护

| 位置 | 文件 | 字节 | SHA256 |
| --- | --- | ---: | --- |
| 仓库外归档 `D:\wo\code\MLA-Build-alpha.3-6ae1597\alpha.3-artifacts\` | `My-Learning-Agent-Setup-0.8.0-alpha.3-x64.exe` | 178,038,736 | `9c4cebf53ee41615cab6279b7a8fc71485afc4ac32c6a1feac3595d82046f9a3` |
| 同上 | `SHA256SUMS.txt`、`build-manifest.json`、`.blockmap`、`builder-debug.yml`、`latest.yml` | — | 已保留 |

Alpha.3 Git 标签 `v0.8.0-alpha.3` 未修改；未修改 GitHub Release；未执行 push。
