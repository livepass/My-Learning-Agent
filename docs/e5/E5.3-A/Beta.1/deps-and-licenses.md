# LearnSpace Beta.1 — 依赖升级、原生库授权材料与安装包许可完整性

本报告记录 Stage B 在独立工作树（`<workspace>/beta1-deps`，基于提交 `2f9f2b8`，不含重命名改动）上的实际依赖安装、运行时加载探针、Windows 打包、NSIS 内部载荷复核与 5 项防篡改负例结果。本文只陈述工程事实与证据缺口，不构成法律结论。

- 执行环境：Windows 11 家庭中文版（x64），Node.js `v24.14.0`，npm `11.9.0`，Electron `42.3.0`，`electron-builder` `26.8.1`
- 未修改 `<workspace>/source/dist-electron` 中的 Alpha.3/4/5 历史构建物，未读取或修改 `%APPDATA%\My Learning Agent`

## 1. 锁文件与运行时探针

1. **锁文件变更（仅 3 行）**：
   - 将 `node_modules/react-remove-scroll-bar` 从 `2.3.8`（缺 `LICENSE` 且上游不存在对应 `gitHead`）精确升级为 `2.3.9`（`https://registry.npmjs.org/react-remove-scroll-bar/-/react-remove-scroll-bar-2.3.9.tgz`，`integrity: sha512-U6bw41y+wEfQ0cIkoAsQOjJh1X73O4QA9HukDUY3wFeFyFWfKMHt4P7l44hfM6WesWeOH3gR3zHyInHNvKKcXg==`）。
   - 经逐文件比对 `2.3.9` tarball 与本地 `2.3.8`：26 个代码/类型/README 文件全部字节一致（`sameAs2.3.8 = true`），新增 `LICENSE`（MIT，Copyright (c) 2025 Anton Korzunov）。
   - `package-lock.json` SHA-256：`80121bd34a5a71b005c06ffc91fa4a8842927e943e7884639a5d99d5d2ce18ab`。
2. **`npm ci`**：在 `<workspace>/beta1-deps` 退出码 `0`。`npm ls whatwg-url tr46 webidl-conversions proxy-agent-negotiate node-fetch` 中仅 2 处刻意配置的 `overrides` 标为 `invalid`：
   - `proxy-agent-negotiate@1.1.1`（覆盖 `1.1.0`）
   - `whatwg-url@16.0.1`（覆盖 `tesseract.js@7.0.0/node-fetch@2.7.0` 下的 `^5.0.0`）
3. **运行时加载探针（`scripts/beta1-dep-probe.cjs`）**：在 Node `24.14.0` 与 Electron `42.3.0`（`ELECTRON_RUN_AS_NODE=1`）双环境下均通过（`7/7 PASS`），覆盖：
   - `tesseract.js -> node-fetch@2.7.0 -> whatwg-url@16.0.1`、`tr46@6.0.0`、`punycode`（`xn--fsqu00a.xn--0zwm56d`）
   - 根级 `node-fetch@3.3.2` 不受覆盖影响
   - `proxy-agent-negotiate@1.1.1`（`createNegotiateAuth`）
   - `node:sqlite`
   - `@llamaindex/liteparse@1.5.3`（`LiteParse`、`searchItems`）
   - `tesseract.js`
   - `sharp@0.34.5`（`vips 8.17.3`）

## 2. 首次真机打包暴露的 15 项浏览器/运行依赖许可溯源修复

提交 `481f0ac` 标注为“仅源码审阅”。本轮首次在 Windows 上完整执行 `scripts/third-party-notices.cjs`（ASAR 内 234 个 `package.json` 为 0 问题，Vite 产出 `third-party-modules.json` 共 255 项），发现并逐项闭环 15 个缺失许可声明或固定文本的依赖（未放宽任何 `families` 正则，未对未知缺失许可放行）：

| 处置类别 | 包名与版本 | 证据与改动 |
| --- | --- | --- |
| 精确升级 | `react-remove-scroll-bar@2.3.9` | 替代缺 `LICENSE` 的 `2.3.8`，见第 1 节 |
| 双许可支持 | `dompurify@3.4.14`（`(MPL-2.0 OR Apache-2.0)`） | 仅当包内 `primary` 文件集合同时满足 MPL-2.0 与 Apache-2.0 特征时放行，同时收录 `LICENSE` 与 `LICENSE-MPL` |
| 缺失 manifest `license`（固定已审阅 SHA-256） | `@mariozechner/mini-lit@0.2.1`（MIT）、`khroma@2.1.0`（MIT） | 在 `scripts/licenses/pins.json` 的 `reviewed` 中固定 `version`、`integrity` 与包内 `LICENSE`/`license` 摘要，升级即阻断 |
| 简短 Apache-2.0 声明补全全文 | `@aws/lambda-invoke-store@0.3.0`、`idb-keyval@6.2.4`、`streamdown@2.6.0`、`@streamdown/cjk@1.0.3`、`@streamdown/code@1.1.1`、`@streamdown/math@1.0.2`、`@streamdown/mermaid@1.0.2`、`remend@1.3.1` | 固定 `scripts/licenses/apache-2.0.txt`（SHA-256 `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`）与 `aws-lambda-invoke-store-0.3.0-notice.txt`（SHA-256 `d4290ed64c2edd0fce1d84e3f9dfb2881240fe534def76b8cd29ed6af683e287`），保留各自包内原声明 |
| 缺失独立许可文件（固定上游全文） | `fastdom@1.0.12`（MIT）、`rehype-katex@7.0.1`（MIT）、`remark-math@6.0.0`（MIT） | `fastdom-1.0.12.txt` 取自已锁定 `README.md` 许可段（`README.md` SHA-256 `cc5669ab6f7741bb061c8a7244addc8e3af1f84ec7d2445744b59d0169a87d11`，提取段 SHA-256 `50c0de64f5cd5e39859b43f7eca7f5843fb3c3d5ac7e34a453e27419ad51e08c`）；`rehype-katex-7.0.1.txt` 与 `remark-math-6.0.0.txt` 取自各自 `gitHead` 根目录 `license`（SHA-256 `cb992262f361a5359e6771c28740d33c7041e15332ae8537fae40538992591a9`） |

`scripts/third-party-notices.cjs` 对 `pins.reviewed` 同时校验 `version` 与 `integrity`，任何依赖升级都会立即触发 `Review license` 阻断打包。

## 3. 打包产物与 NSIS 内部载荷校验

在 `<workspace>/beta1-deps` 运行 `npm.cmd run desktop:dist:win`（含 `desktop:build`、`electron-builder --win nsis --x64 --publish never`、`desktop:verify:win`）退出码 `0`。

- 安装包：`My-Learning-Agent-Setup-0.8.0-alpha.6-x64.exe`（`165,673,941` 字节，未签名 `NotSigned`）
- 安装包 SHA-256：`b0a60272264a5af3620c03ee8b4fee06a5c966485d61aa276189a806f932ad86`
- ASAR：`20,230` 个条目，`app.asar.unpacked` 共 `103` 个文件
- `resources/THIRD-PARTY-NOTICES.txt`：`566,957` 字节，SHA-256 `f13ca0eba1161b7d512f7603fa8509e1e3f2459958c7dbdefebac267daf7ed5f`
- `resources/THIRD-PARTY-NOTICES.json`：`491` 个条目（含 64 个 KaTeX 字体文件），SHA-256 `e4139e6521d81aa3602ae6ccc87b78690e57db70c170647071af2084bdd90164`
- 依赖闭包校验：`dependency closure: OK — 23 highlight.js specifier(s) resolved from the packaged importer to nested highlight.js@10.7.3 (root highlight.js@10.7.3 present, not used); synthetic highlight 199 bytes [asar: 20230 entries]`

从 NSIS 安装包内 7z 流直接提取并比对全部 9 份文件均与 `win-unpacked` 字节一致：

| 安装包内路径 | SHA-256 |
| --- | --- |
| `LICENSE.electron.txt` | `5154e165bd6c2cc0cfbcd8916498c7abab0497923bafcd5cb07673fe8480087d` |
| `LICENSES.chromium.html` | `e3c8a6093358521d4512d68945e16338755e687619196e63948d46c9267537b6` |
| `resources/LICENSE.txt` | `0f85ea6f927238f72fdba58937d847dcb0b34ee5599437595216aba6217ca553` |
| `resources/THIRD-PARTY-NOTICES.txt` | `f13ca0eba1161b7d512f7603fa8509e1e3f2459958c7dbdefebac267daf7ed5f` |
| `resources/THIRD-PARTY-NOTICES.json` | `e4139e6521d81aa3602ae6ccc87b78690e57db70c170647071af2084bdd90164` |
| `resources/app.asar` | `bcd5b4243feae1078286b2fed16a0beadf9a64cd0eb815b22ff7f77c7ac35680` |
| `resources/app.asar.unpacked/node_modules/@img/sharp-win32-x64/lib/libvips-42.dll` | `f8d356def73941668252347b825055310e99023ff77c7d3036e592d0771e1529` |
| `resources/app.asar.unpacked/node_modules/@img/sharp-win32-x64/lib/libvips-cpp-8.17.3.dll` | `f1b3c3eeea1b6a8292a69d78dd2cd1debacb9951cabdd9217a57e34137570cd1` |
| `resources/app.asar.unpacked/node_modules/@img/sharp-win32-x64/lib/sharp-win32-x64.node` | `afc813593f255968ddae8f1d66557e0f96484bb374606e4eb2267a7dbc7cb25a` |

## 4. 5 项防篡改负例验证

逐项备份 `.bak` 后篡改目标文件，运行 `node scripts/desktop-verify-win.mjs`，验证全部非零退出并阻断，随后恢复原文件并复验退出码 `0`：

| # | 篡改目标 | 篡改方式 | 退出码 | 阻断输出 |
| --- | --- | --- | --- | --- |
| 1 | `resources/THIRD-PARTY-NOTICES.txt` | 追加文本 | `1` | `FAIL 第三方许可校验失败 Notice verification failed: txt` |
| 2 | `resources/THIRD-PARTY-NOTICES.json` | 追加文本 | `1` | `FAIL 第三方许可校验失败 Notice verification failed: json` |
| 3 | `scripts/licenses/katex-0.16.47.txt` | 追加文本 | `1` | `FAIL 第三方许可校验失败 Unrecognized notice: katex-0.16.47.txt` |
| 4 | `resources/LICENSE.txt` | 追加文本 | `1` | `FAIL resources/LICENSE.txt 缺失、非普通文件或与项目 MIT 许可及署名不一致`；`FAIL 第三方许可校验失败 NSIS mismatch: resources/LICENSE.txt` |
| 5 | `resources/app.asar` | 末尾翻转 1 bit | `1` | `FAIL 第三方许可校验失败 Notice verification failed: json` |
| 复验 | 全部恢复原文件 | 无 | `0` | `desktop:verify:win 通过` |

## 5. `@img/sharp-win32-x64@0.34.5` 原生组件清单与合规缺口（PARTIAL）

数据来源：`node_modules/@img/sharp-win32-x64/README.md` 与 `versions.json`（均已打包进入 `THIRD-PARTY-NOTICES.txt`）。包本身随附 Apache-2.0 `LICENSE`，并已额外附带 GPL-3.0、LGPL-3.0 与 MPL-2.0 通用全文。

| 组件 | `versions.json` 版本 | `README.md` 声明许可 | 备注 / 交付状态 |
| --- | --- | --- | --- |
| `sharp-win32-x64`（外层） | `0.34.5` | Apache-2.0 | 已附全文及二进制摘要 |
| `aom` | `3.13.1` | BSD 2-Clause + Alliance for Open Media Patent License 1.0 | 仅 `README.md` 摘要 |
| `cairo` | `1.18.4` | MPL-2.0 | **PARTIAL**：已附 MPL-2.0 文本，未随包提供对应源码获取说明/源码包 |
| `cgif` | `0.5.0` | MIT | 仅 `README.md` 摘要 |
| `expat` | `2.7.3` | MIT | 仅 `README.md` 摘要 |
| `fontconfig` | `2.17.1` | fontconfig Licence (BSD-like) | 仅 `README.md` 摘要 |
| `freetype` | `2.14.1` | freetype Licence (BSD-like) | 仅 `README.md` 摘要 |
| `fribidi` | `1.0.16` | LGPLv3（via LGPLv2/v2.1 or later） | **PARTIAL**：已附 LGPL-3.0/GPL-3.0 文本，未随包提供对应源码/重链接说明 |
| `glib` | `2.86.1` | LGPLv3 | **PARTIAL**：同上 |
| `harfbuzz` | `12.1.0` | MIT | 仅 `README.md` 摘要 |
| `highway` | `1.3.0` | Apache-2.0, BSD 3-Clause | 仅 `README.md` 摘要 |
| `lcms` | `2.17` | MIT | 仅 `README.md` 摘要 |
| `libarchive` | `3.8.2` | BSD 2-Clause | 仅 `README.md` 摘要 |
| `libexif` | `0.6.25` | LGPLv3 | **PARTIAL**：同上 |
| `libffi` | `3.5.2` | MIT | 仅 `README.md` 摘要 |
| `libheif` | `1.20.2` | LGPLv3 | **PARTIAL**：同上 |
| `libimagequant` | `2.4.1` | BSD 2-Clause | 仅 `README.md` 摘要 |
| `libnsgif` | **未列出** | MIT | `README.md` 列出，但 `versions.json` 未包含其版本号 |
| `libpng` | `1.6.50` | libpng License | 仅 `README.md` 摘要 |
| `librsvg` | `2.61.2` | LGPLv3 | **PARTIAL**：同上 |
| `libspng` | `0.7.4` | BSD 2-Clause, libpng License | 仅 `README.md` 摘要 |
| `libtiff` | `4.7.1` | libtiff License (BSD-like) | 仅 `README.md` 摘要 |
| `libvips` | `8.17.3` | LGPLv3 | **PARTIAL**：同上 |
| `libwebp` | `1.6.0` | New BSD License | 仅 `README.md` 摘要 |
| `libxml2` | `2.15.1` | MIT | 仅 `README.md` 摘要 |
| `mozjpeg` | `0826579` | zlib, IJG, BSD-3-Clause | 仅 `README.md` 摘要 |
| `pango` | `1.57.0` | LGPLv3 | **PARTIAL**：同上 |
| `pixman` | `0.46.4` | MIT | 仅 `README.md` 摘要 |
| `proxy-libintl` | `0.5` | LGPLv3 | **PARTIAL**：同上 |
| `zlib-ng` | `2.2.5` | zlib Licence | 仅 `README.md` 摘要 |

**说明**：LGPLv3 / MPL-2.0 组件的对应源码交付义务、二进制重链接/替换说明以及上述组件的逐个上游版权原文随包补齐均标记为 **PARTIAL**，公开正式分发前仍需专项闭环。
