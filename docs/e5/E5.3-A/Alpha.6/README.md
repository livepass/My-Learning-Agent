# 0.8.0-alpha.6 · 内部 Windows x64 候选

仅供本地独立验收。构建和静态校验通过，E5.3-A 整体 PARTIAL。未运行新安装器、卸载器或桌面应用。未切换产品身份、迁移真实数据、调用模型、推送或发布。原作者署名及许可保留。

## 交付身份

相对于当前仓库的父目录，交付目录为 `a6-5ce1472/candidate/`。仅内部移动此目录，禁止附带沙箱、工具、配置或原始日志。交付清单见 candidate-manifest.json、FILE-HASHES.txt。校验口径区分构建前登记的 source.txt 和构建后校验的 build-manifest.json。

| 项 | 实测 |
| --- | --- |
| 文件 | `My-Learning-Agent-Setup-0.8.0-alpha.6-x64.exe` |
| 长度 / SHA-256 | 165407420 字节 / `3b9b3de87a3c0fbd04de05d9304678a7baa4e12cb60f7db454b8d87b6f87e56d` |
| 构建源 | `5ce14721d84c64295eeca0a47a8bf2b002de7464`，独立本地克隆，源码树 `fe8e5358bbe7bbade4433106601b86bd868cbba6`，开始和验证时干净 |
| UTC 时间 | 2026-12-26 11:38:09–11:42:48 构建，11:43:05–11:49:58 打包 |
| 版本 | Node 24.14.0、npm 11.9.0、Electron 42.3.0、electron-builder 26.8.1、NSIS 3.0.4.1 |
| 身份 | My Learning Agent，com.mylearningagent.desktop，按 appId 推导 GUID 07fc62f6-4396-5e45-9e6e-1077ee916183。与 024cc32 的安装配置一致，卸载不删应用数据，实际覆盖升级未测 |
| PE | 安装器与应用 FileVersion 均为 0.8.0-alpha.6，ProductVersion 分别为 0.8.0-alpha.6 和 0.8.0.0。主程序机器码 0x8664，两个签名状态均为 NotSigned |
| 冻结 Alpha.5 | 024cc32，165404134 字节，操作前后原包 SHA-256 `a2d4d65ab06be587d09151209a352ba0ac58ad1f17033d41249742fa209ae637` |

## 构建和验证

基于 a7e655f 只改三处 package.json 和锁文件中的版本。在独立副本使用本地依赖、离线 npm、全新用户/配置/临时目录、未传入用户环境凭据。Electron 发行包 SHA-256 `01889ff05a2852b86f34e274f0fd7dc41f31ccc500a8d4e07d43f4984b8cec9a` 与本地 checksums.json 一致。解压排除 default_app.asar 和 version，独立复制 NSIS、资源及 PE 工具缓存。没有执行 npm install。下列为隔离环境内实际使用的核心命令，$base 为构建父目录 a6-5ce1472，工具及日志的摘要见 evidence-index.json。

```powershell
npm.cmd run build
node scripts/desktop-doctor.mjs
node --require "$base\static-uninstaller.cjs" node_modules/electron-builder/cli.js --win nsis --x64 --publish never "--config.electronDist=$base\runtime"
npm.cmd run desktop:verify:win
node "$base\parse-nsis.cjs"
.\node_modules\7zip-bin\win\x64\7za.exe x "$base\nsis\app-64.7z" "-o$base\payload" -bd
node "$base\inspect.cjs"
node "$base\compare-deps.cjs"
node --test scripts/learnspace-preview.test.cjs scripts/project-license.test.cjs
node node_modules/vitest/vitest.mjs run --maxWorkers=2 electron/ PracticeQuestionCard.test.tsx LearnContextPanel.test.tsx ProfilePage.courses.test.tsx TodaySessions.test.tsx LearnSessionRow.test.tsx CodeTheme.test.tsx PracticePage.test.tsx learning-event-course-isolation.test.ts concept-course-isolation.test.ts server.desktop-shutdown.test.ts pending-writes.test.ts process-fallback.test.ts
```

默认 Windows 打包分支会执行生成卸载器的中间 EXE。独立辅助脚本仅在此次 CLI 进程内将该步骤限定为一次指定路径的 UninstallerReader 静态提取，出错直接停止。未改项目或依赖文件。最终外层 CRC32 89db10d6，内嵌卸载器与静态提取物摘要相同。解压 7z 后的 180 个文件与打包目录逐个比对一致。app.asar 共 20143 项，全部 934 个前端文件、后端入口、主进程、预加载和应用版本核对通过。仓库定义的敏感路径和疑似密钥扫描通过，仅覆盖脚本所查范围。

打包器报告 DEP0190、npm ELSPROBLEMS、多余项和重复依赖。rimraf 6.1.2、xlsx 0.20.3 与锁文件一致，本地 xlsx 压缩包通过 SHA-512 完整性核对。未执行自动修复。与之前已核对并锁定摘要的 Alpha.5 app.asar 对比，17269 个 node_modules 文件路径与字节一致。对新安装器实际提取的归档再次检查，从 pi-coding-agent 的 syntax-highlight.js 解析 23/23 个说明符到嵌套 highlight.js 10.7.3，未使用根副本，合成高亮成功。

## 许可与验收边界

提取的 resources/LICENSE.txt 为 1101 字节，SHA-256 `0f85ea6f927238f72fdba58937d847dcb0b34ee5599437595216aba6217ca553`，与仓库 MIT 全文逐字节一致，含 Copyright (c) 2026 Inno Agent Contributors。Electron 与 Chromium 许可均在包内。third-party-licenses.json 对 232 个归档依赖实例记录名称、版本与许可声明，列出 213 个许可及声明类文件。37 个实例未定位到各自独立许可文件，其中 17 个另附同名同版本本地许可，20 个列于 dependency-comparison.json 的 unknown。补充文件未写入安装包。lockfile-licenses.json 为含开发工具的锁文件范围。上述清单不能覆盖所有已编译前端模块的实际使用情况，公开分发前须另审。

## 回归及失败记录

- 原始候选源的 Node 版本及许可测试通过 3 项。两次同范围 Vitest 均为 382 通过、1 失败，单跑 PracticePage 97/97。24 次仅插入观察点的诊断复现 1 次时序错误，先清空 spy，后收到 PracticePage.tsx 第 312 行的挂载读取。成功和失败用例均需先观察到挂载读取，再清空 spy 验证 finalize 行为。
- 单独的测试提交 `324d78e4a7372ffabf8b35e714fa4000f63458a8` 只改 PracticePage.test.tsx，保留原本提交后的正反断言。相同诊断 24/24，未计入正式回归。另一副本的 npm run build 通过，对照原构建 934 个前端和 1026 个后端文件，均逐字节相同。EXE 一直来自 5ce1472。
- 测试副本提前并行运行测试时 349 通过、34 个 bootstrap 失败。该用例依赖 resolveDesktopServerScript 检查的 dist/server.js，当时后端构建还没有完成。应先构建再运行这一组测试。
- 完成构建后重跑，postbuild-vitest.log 显示 22 文件、383 通过、0 失败、0 跳过，61.45 秒。final-node.log 显示 3/3 通过。非全仓测试，未累加诊断、重试或其他候选结果。
- candidate-manifest.json SHA-256 `14d0f8231296229305538166f8309057306806daec2b0922061359f900f3c3f0`。evidence-index.json SHA-256 `f967e3b0cdf025be198ada83740e17bfe79ab56162c5fd8a002614df47b15fbb`。FILE-HASHES.txt SHA-256 `8ad4f88bc53a3fd9ec52fdec0050b9cfbdc0725b05bbaaa0084a3a335af4cfbf`，其余 19 件逐一复核。记录及清单见本目录同名副本。

## 后续门禁

[本候选验收表](acceptance.md) 覆盖 B 组独立生命周期、U 组实际界面和 M 组双课非空误区。均为 NOT RUN，Alpha.6 宿主机 UI 也未测。先在独立可恢复 Windows x64 环境用合成数据验证 B 和 U。真实模型仅在另行明确授权与预算后执行 M。保持[原门禁](../acceptance-report.md)，安装器被安全策略拦截即停。不得以宿主机 Alpha.5 的同名普通练习 PASS 结转。
