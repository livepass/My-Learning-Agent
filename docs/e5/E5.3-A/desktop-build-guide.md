# E5.3-A Windows 构建指南与依赖验证

## 1. 环境

| 项 | 值 |
| --- | --- |
| OS | Windows 11 Home China (10.0.22000) |
| Node | 24.14.0 |
| npm | 11.9.0 |
| Electron | 42.3.0（devDependency，锁定） |
| electron-builder | 26.8.1 |
| 版本 | 0.8.0-alpha.2（根 / 后端 / 前端 / lock 四处一致；R2.2 起） |
| appId | com.mylearningagent.desktop |

`npm config get ignore-scripts` 必须为 `false`，否则 `electron` 的安装脚本不会下载 `node_modules/electron/dist/electron.exe`。缺失时执行 `node node_modules/electron/install.js`。

## 2. npm scripts

| 命令 | 作用 |
| --- | --- |
| `npm run desktop:doctor` | 只读预检：Node、四处版本一致、Electron 运行文件、electron-builder、前后端产物、ICO/PNG、Electron 入口、vendor 包 SHA256 |
| `npm run desktop:icon` | 由 `build/icon.png` 生成多尺寸 `build/icon.ico`（16/24/32/48/64/128/256） |
| `npm run desktop:smoke` | **仅 dry-run**：校验沙箱参数（含 learner/l2/l3/configFile/uiState 派生路径）与打包可执行文件，不创建进程；需 `--exe --sandbox-root --user-data --documents` |
| `npm run desktop:build` | `npm run build` + `desktop:doctor` |
| `npm run desktop:pack:win` | 生成 `dist-electron/win-unpacked` |
| `npm run desktop:dist:win` | 生成 NSIS 安装包（`--publish never`） |
| `npm run desktop:verify:win` | 校验产物 + 依赖闭包 + 生成 `SHA256SUMS.txt` / `build-manifest.json` |

全部脚本从仓库根目录用 PowerShell / cmd 均可执行，不依赖全局工具或私有路径。

## 3. 依赖准备（可复现）

- `vendor/xlsx-0.20.3.tgz` 被 `.gitignore` 忽略（`/vendor/`），安装依赖前必须就位。
  当前校验和：`8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8`。
  `desktop:doctor` 打印其 SHA256 前缀，缺失时给出获取提示（不中断打包，因为打包不需要它）。
- 不无依据升级 Electron / electron-builder / xlsx / rimraf；版本以 lockfile 为准。

## 4. 打包配置要点

```jsonc
{
  "asar": false,
  "npmRebuild": false,
  "afterPack": "scripts/after-pack.cjs",
  "extraResources": [{ "from": "build/icon.png", "to": "icon.png" }]
}
```

- **`asar: false`**：后端需要在真实文件路径上加载 ESM 与原生资源；本轮不启用 ASAR。代价（体积与文件数）已记录。
- **`afterPack`**：electron-builder 的依赖收集会丢掉 `@earendil-works/pi-coding-agent` 嵌套的 `highlight.js@10.7.3`，导致启动报 `ERR_PACKAGE_PATH_NOT_EXPORTED`。钩子在打包后从仓库镜像该嵌套目录，并断言其存在，否则打包失败。
- **`files`** 只保留运行时必需：`electron/**/*`、后端 `dist`、前端 `dist`、`node_modules/**`（排除开发依赖、`*.map`、测试目录等）。
- **排除项（本轮新增）**：`!electron/desktop-test-doubles.ts`、`!electron/tsconfig.json`、`!apps/learning-agent/dist/**/*.test.*`。上一候选包内含 171 个编译后的后端测试文件与测试替身，已清除。
- **`win.target`** 仅 `nsis`。
- **NSIS**：`oneClick: false`、`perMachine: false`、`allowToChangeInstallationDirectory: true`、创建桌面/开始菜单快捷方式、`deleteAppDataOnUninstall: false`（配置，未验证）。

## 5. 依赖闭包验证（P6，修正后）

`node scripts/desktop-depcheck.mjs` 做的不是版本号比较：

1. 读打包后的真实 importer `resources/app/node_modules/@earendil-works/pi-coding-agent/dist/utils/syntax-highlight.js`，提取其中 `highlight.js` 说明符；
2. 以 **importer 所在目录为 cwd** 启动 `node --input-type=module -e`，让 Node 真实 ESM 解析器从 `syntax-highlight.js` 自己的位置向上查找 `node_modules`（上一版 `import.meta.resolve(spec, parent)` 在 Node 24.14 忽略第二参，属假阳性，已弃用）；
3. 用 `realpath` + `path.relative` 判定边界（不是 `startsWith`），要求每个解析结果都落在包内**嵌套**的 `@earendil-works/pi-coding-agent/node_modules/highlight.js` 内，不能落到根级副本、源码仓库或全局模块；
4. 输出根 / 嵌套版本、解析路径所属版本，并用合成 Python fenced code 跑一次真实高亮（199 字节），必须产出 `<span`。

本轮结果：

```
dependency closure: OK — 23 highlight.js specifier(s) resolved from the packaged importer to nested highlight.js@10.7.3 (root highlight.js@10.7.3 present, not used); synthetic highlight 199 bytes
```

说明：开发仓库根级 `highlight.js` 为 11.12.0、嵌套为 10.7.3；打包后两者均为 10.7.3，检查证明实际解析目标是嵌套路径。`electron/depcheck.test.ts` 用临时副本夹具验证了：根 11.12.0 / 嵌套 10.7.3 版本不同、嵌套缺失、嵌套 v11 子路径不支持、解析逃逸到包外父级 `node_modules`、importer 缺失。检查不修改真实 `node_modules`，不读取真实 Markdown。该检查已接入 `desktop:verify:win`。

## 6. 产物与清单

```
dist-electron/
├── My-Learning-Agent-Setup-0.8.0-alpha.1-x64.exe   177,828,984 B
├── My-Learning-Agent-Setup-0.8.0-alpha.1-x64.exe.blockmap
├── SHA256SUMS.txt
├── build-manifest.json
├── latest.yml
├── win-unpacked/
└── history/
    ├── 0.8.0-alpha.1-ae14d562/   （修复前旧包，仅历史证据）
    ├── 0.8.0-alpha.1-3387572d/   （上一轮候选，仅历史证据）
    ├── 0.8.0-alpha.1-e2ca6aac/   （R1 首次重建，含测试辅助文件，仅历史证据）
    ├── 0.8.0-alpha.1-462b766c/   （R1 交付候选，仅历史证据）
    ├── 0.8.0-alpha.1-40232daa/   （R2 交付候选，仅历史证据）
    └── 0.8.0-alpha.1-3a86fb76/   （R2.1 交付候选，仅历史证据）
```

> R2.2 说明：以下为 R2.1 历史候选记录；0.8.0-alpha.2 当前候选见 [R2.2/build-manifest.md](./R2.2/build-manifest.md)（由 `4fdf358` 构建，`My-Learning-Agent-Setup-0.8.0-alpha.2-x64.exe`，177,839,679 字节，SHA256 `f4fb44a69b820d5d5c598fa7bd21caeb8705d51e5c040c755ffca884d68971fd`），旧 alpha.1 候选 `3a86fb76` 已归档到 `dist-electron/history/0.8.0-alpha.1-3a86fb76/`。

R2.1 候选（由提交 `c6aa956` 构建）：

| 项 | 值 |
| --- | --- |
| 字节 | 177,828,984 |
| SHA256 | `3a86fb76cf80a4fc336dcf1ad3a19c7a9eaf8bfb05f81cd1e5c3b72a125abdf1` |
| 签名 | `NotSigned` |
| 构建开始 / 结束（UTC） | 2026-12-25T00:24:27Z / 2026-12-25T00:30:22Z |
| 构建前工作区差异 | 已跟踪文件无差异；仅未跟踪 `.tmp_maas/`、`.tmp_repro/`（不打包）；被打包源码与 `c6aa956` 一致 |

`build-manifest.json` 字段语义：

| 字段 | 含义 |
| --- | --- |
| `installerMtime` | 安装包 mtime —— 构建脚本可观测的构建时间代理值 |
| `verifiedAt` | 本次校验时间 |
| `gitCommitAtVerification` / `workingTreeDirtyAtVerification` | **校验时**的 Git 状态（布尔 dirty），不是构建时状态 |
| `installerBytes` / `installerSha256` / `signature` | 产物事实 |
| `lockfileSha256` | lockfile 摘要 `456ddbf0…` |

不得把校验时的 Git 状态当作构建证据；构建来源以上表"由提交 `c6aa956` 构建"与包内关键文件 SHA256 对照为准（`main.js de8a1a48…`、`shutdown-client.js ab96ab81…`、`sandbox.js 1a9a0ffb…`、`readiness.js 3926a6ea…`、`server.js 3e7a84e8…`、`process-fallback.js 7d4db362…`、`file-store.js 7ac83f60…`、`index.html 9dc3a4ca…`）。

## 7. 已知构建告警与检查盲区

- `ELSPROBLEMS: invalid: xlsx@0.20.3 / rimraf@6.1.2`：`file:` 依赖与 overrides 的 npm 元数据判定，**不影响运行时**（后端不 import xlsx）。未做无依据升级。
- `asar usage is disabled`：显式选择，非疏漏。
- `DEP0190`（electron-builder 依赖收集阶段传 shell 参数）：仅告警。
- 未签名：无代码签名证书，如实标记 `NotSigned`。
- 内容检查盲区：密钥模式扫描不覆盖 `node_modules`（含上游包自带 `*.test.js`）、二进制、>4 MB 文件、`web/dist` 与 `*.map`；不得宣称"绝对无秘密 / 个人数据"。
