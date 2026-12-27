# E5.3-A-R2.4 0.8.0-alpha.4 构建清单

> 本文件在最终构建前以占位值提交，使构建时已跟踪文件干净；构建/校验完成后仅回填本文件与验收/发布说明中的实测值（不修改任何生产代码）。
>
> 构建后提交说明：构建/校验完成于 commit `cff1866`；随后仅提交了文档回填、`scripts/desktop-smoke.mjs` 的 asar 路径分隔符修复（仅 dry-run 工具，不进入安装包）以及 `apps/learning-agent/web/src/react/MarkdownArtifact.test.tsx` 的文件级测试超时上限调整（测试文件不进入安装包）。`electron/`、`apps/learning-agent/dist/`、`apps/learning-agent/web/dist/` 与 `package.json` 的生产内容未再变化，因此无需重新打包；本清单的 `gitCommitAtVerification` 仍准确指向构建/校验时的 `cff1866`。

## 1. 构建来源

| 项 | 值 |
| --- | --- |
| 分支 | `feat/e53-a-r24-alpha4` |
| 基线 | `v0.8.0-alpha.3` / `6ae15973c7b58ee479ca56bdeec94722d9ec353d` |
| 构建源码 commit | `cff18666a559707b6c075475a080e019430ae6a8` |
| 构建前工作区状态 | 已跟踪文件干净（`git status --porcelain` 为空） |
| 构建开始（UTC） | 2026-12-25T11:43:48Z |
| 构建结束（UTC） | 2026-12-25T11:52:05Z |
| 安装包 mtime（UTC） | 2026-12-25T11:52:02.607Z |
| 校验时间（UTC） | 2026-12-25T11:52:24.754Z |
| Node / npm | 24.14.0 / 11.9.0 |
| Electron / electron-builder | 42.3.0 / 26.8.1 |
| 目标 | win32 x64，NSIS |
| 版本 | 0.8.0-alpha.4（根 / 后端 / 前端 / lock 四处一致） |
| package-lock.json SHA256 | 4aba39bfe2313720784886baea98b27949123ac9067ce266539925de3de31c99 |

## 2. 安装包

| 项 | 值 |
| --- | --- |
| 绝对路径 | `D:\wo\code\MLA-Build-alpha.3-6ae1597\source\dist-electron\My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe` |
| 字节数 | 165,397,150（157.7 MiB） |
| SHA256 | `e9b7e2eec9eb7c23275b7d56161797fa7090473f5de2ee2b5619c896ada23be1` |
| 签名状态 | `NotSigned`（无证书，不伪造） |
| ProductVersion | `0.8.0-alpha.4` |
| FileVersion | `0.8.0-alpha.4` |
| 清单 | `dist-electron/SHA256SUMS.txt`、`dist-electron/build-manifest.json` |
| 同目录产物 | `My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe.blockmap`、`latest.yml`、`win-unpacked/` |

## 3. 包结构（ASAR）

| 项 | 值 |
| --- | --- |
| `build.asar` | `true` |
| `build.asarUnpack` | `["**/*.node"]` |
| `resources/app.asar` | 1 个归档文件，条目数 20,141（含目录条目） |
| `resources/app.asar.unpacked` | 103 个文件（约 52 MB，native 依赖由 electron-builder 智能解包） |
| 对比 Alpha.3 `asar=false` | 18,451 个散落文件（同源 `asar=false` 测试构建 18,538 个） |
| 嵌套 `highlight.js` | 位于 `app.asar` 内 `node_modules/@earendil-works/pi-coding-agent/node_modules/highlight.js/package.json`（afterPack 硬校验） |
| 归档完整性 | `@electron/asar` 可列出并提取关键运行文件；`desktop-verify-win` 通过 |

## 4. 关键文件一致性（源码 = 包内副本）

| 文件 | SHA256 | 一致 |
| --- | --- | --- |
| `electron/main.js` | `bee94c022395266a6f8146d3c4ee936b28343485e567c3b3998195e6afee9acb` | 是 |
| `electron/preload.cjs` | `ac82439161a01d1fe838bf80c5437c14d7a231a02116266802395cd7eb1a6c68` | 是 |
| `electron/desktop-runtime.js` | `3f6b73d11a21ee3b2dd4f9a49cffad61f639519883c2fb7bf55c83231dd719d3` | 是 |
| `electron/readiness.js` | `fdcec279b6bd2c69f66aa65cd2579f12310306b47bdc560b3a34acfc94f6d6ff` | 是 |
| `apps/learning-agent/dist/server.js` | `af8e3b1b3e06542a5979251cb605499ac299f3cc074c9bd2ce66c73b910a19d5` | 是 |
| `apps/learning-agent/web/dist/index.html` | `4e3062fc345c6c16362c0c6334a15bc7dfaf2ee6d1c254cbadd430f63c7cf33a` | 是 |

## 5. 校验结果

- `npm run desktop:verify:win`：通过（安装包 157.7 MB、有效 PE、运行文件齐全、无密钥/用户数据/开发目录、依赖闭包 OK；见 `.tmp/desktop-verify.log`）
- 依赖闭包：`dependency closure: OK — 23 highlight.js specifier(s) resolved from the packaged importer to nested highlight.js@10.7.3 (root highlight.js@10.7.3 present, not used); synthetic highlight 199 bytes [asar: 20141 entries]`
- 独立 SHA256 复算：`sha256sum` 与独立 `Get-FileHash -Algorithm SHA256` 均为 `e9b7e2eec9eb7c23275b7d56161797fa7090473f5de2ee2b5619c896ada23be1`，与 `SHA256SUMS.txt` / `build-manifest.json` 一致
- PE 版本信息：`ProductVersion=0.8.0-alpha.4`、`FileVersion=0.8.0-alpha.4`（读取 PE 文件版本信息）
- 文件时间：安装包 mtime 晚于最终源码提交/修改时间：安装包 mtime `2026-12-25T11:52:02.607Z` 晚于 `electron/main.js`（19:42:13+08）、`apps/learning-agent/dist/server.js`（19:44:08+08）、`web/dist/index.html`（19:45:07+08）的最终修改时间
- 内容检查：不含真实 API Key、真实学习资料、测试日志、临时验收目录、旧版 EXE（verify 脚本 asar 扫描 + 人工复核）。
- 密钥扫描盲区：`desktop-verify-win.mjs` 扫描 `electron/`、`apps/` 下 ≤4 MB 的 `js/cjs/mjs/json` 文本（跳过 `node_modules`、`web` 与二进制/大文件）；不宣称“绝对无秘密/个人数据”。

## 6. 历史版本保护

| 位置 | 文件 | 字节 | SHA256 |
| --- | --- | ---: | --- |
| 仓库外归档 `D:\wo\code\MLA-Build-alpha.3-6ae1597\alpha.3-artifacts\` | `My-Learning-Agent-Setup-0.8.0-alpha.3-x64.exe` | 178,038,736 | `9c4cebf53ee41615cab6279b7a8fc71485afc4ac32c6a1feac3595d82046f9a3` |
| 同上 | `SHA256SUMS.txt`、`build-manifest.json`、`.blockmap`、`builder-debug.yml`、`latest.yml` | — | 已保留 |

Alpha.3 Git 标签 `v0.8.0-alpha.3` 未修改；未修改 GitHub Release；未执行 push。
