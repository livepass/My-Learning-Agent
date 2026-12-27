# Alpha.5 独立复核记录 · 2026-12-26

**后续更新**　[宿主机验收与独立复核](host-review.md) 已登记真实模型与安装回执。E5.3-A 仍为 PARTIAL，以下为收到回执之前的工程历史记录。

[界面整改与离线回归](ui-preparation.md) · [独立 Windows 验收表](independent-windows.md)　冻结版安装包不含后续界面修复。

**前次复核时真实桌面与模型 NOT RUN。** 这份记录不能代替 [Windows 回执](windows-receipt.md)。

## 版本及证据范围

- [预发布](https://github.com/livepass/My-Learning-Agent/releases/tag/v0.8.0-alpha.5) 的远程标签指向 `024cc32a0930ba17a16a171ed49828c4517a93b9`。本地仅在其后增加回归测试与文档，测试提交 `8cd38bf345470cdfee8c6cb0a0b5a55af332abe4`。未重打安装包。
- 核对了当前聊天、可见的关联会话、仓库验收文档以及发布后 GitHub Issue、PR 和评论。未找到 Alpha.5 实际回执。外部 Skydive 是否已执行未知。此前 Alpha.4 报告与 Alpha.5 发布前 654 项不计入本次结果。
- GitHub 为公开预发布，EXE 未签名。远程附件摘要、本地原件、交接副本 SHA-256 一致。此次仅查远程元数据，没有重新下载。build-manifest.json 的提交字段是校验时状态，不能单独证明构建来源。

| 附件 | 字节 | SHA-256 |
| --- | ---: | --- |
| My-Learning-Agent-Setup-0.8.0-alpha.5-x64.exe | 165404134 | a2d4d65ab06be587d09151209a352ba0ac58ad1f17033d41249742fa209ae637 |
| SHA256SUMS.txt | 112 | 6562480d740cfde3a47eeead9823847d8ef21a43b1d0450d373c01a0694fa580 |
| build-manifest.json | 814 | 54901949d8c5f8adc3eda7b433e08b4413ccafda860c9b38a69a2180e10a233c |

## 实际工程检查

Windows，Node 24.14.0，Vitest 3.2.4。以下是执行的核心命令。测试前仅保留进程必需的系统和工具路径环境，单独创建源码树外随机合成目录，重定向 HOME、USERPROFILE、APPDATA、LOCALAPPDATA、TEMP、TMP、TMPDIR、INNO_HOME、INNO_DATA_DIR 与 XDG 目录。构建使用离线 npm 和空白用户配置路径。各 HTTP 测试只用回环服务及合成配置。未调用真实模型，未启动安装版。

```powershell
git ls-remote origin refs/tags/v0.8.0-alpha.5
Get-FileHash -Algorithm SHA256 -LiteralPath dist-electron/My-Learning-Agent-Setup-0.8.0-alpha.5-x64.exe
npm.cmd run build
node node_modules/vitest/vitest.mjs run --maxWorkers=2 server.e51-r1-action-gate.test.ts server.e52-b3p4-user-loop.test.ts server.course-daily.test.ts concept-course-isolation.test.ts learning-event-course-isolation.test.ts question-generator.test.ts question-service.test.ts answer-service.test.ts PracticePage.test.tsx PracticePage.action-execution.test.tsx PracticePage.action-intent.test.tsx electron/
node node_modules/vitest/vitest.mjs run --maxWorkers=2 server.desktop-shutdown.test.ts pending-writes.test.ts process-fallback.test.ts
```

| 结果 | 实测 |
| --- | --- |
| PASS 构建 | 后端 tsc、前端 tsc 与 Vite，退出码 0 |
| PASS 学习链与桌面模拟 | 21 文件，429 通过，0 失败，0 跳过，57.16 秒 |
| PASS 关闭协议、待写入与退出处理 | 3 文件，35 通过，0 失败，0 跳过，76.75 秒 |
| 本轮合计 | 24 个不重复文件，464 项。定向回归，未执行全套 |

首轮基线 422 通过、5 失败。临时目录在源码树内，触发 electron/main.js 对 process.cwd() 的工作区排除；只改为平级新目录后原 427 项全部通过。新增两项最初分别因全局观察时间推进导致回忆概率变化、重放改变派生证据排列而未过。核对 projection.ts、state-engine.ts 后改为按 as_of 校验回忆概率、排序比对含重复项的所有 ID。未改生产逻辑。前置结果未重复相加。

- HTTP 用例实际创建两课，验证请求中有对应课程名且不含另一课名。先数学正确，再 Python 错误。核对两份试题的概念 ID 不同、各自会话在账本各有一条对应成绩，数学掌握度与其余状态保持，后台子进程按 PID 确认重启后再核对。模拟模型给固定题目，不能据此判断真实题意。此处测试子进程重启不证明正常桌面退出。
- 工具用例经已注册的学习工具在两课产生同名“变量”和同文非空误区。Python 错答后数学误区记录、掌握度与证据标识保持不变，重放后仍分离。它不证明模型一定主动识别出同一种误区。

本地日志 SHA-256 供对照，未上传原始日志。

| 文件（相对于构建父目录） | SHA-256 |
| --- | --- |
| a5-evidence-700a13c2164a4b0884f933927798af14/build.log | 2c40e3bfa69f262c8d291d10c69c2b6457e034318908bb2aa85e80b57a4656b2 |
| a5-evidence-700a13c2164a4b0884f933927798af14/accept.log | f56d945c67a2dbeec335016f133a46742f8ee6c4e1da45dd11426216afd52159 |
| a5-evidence-0d9a3905c95043dd9ba821a4def39589/accept.log | 385d5f6a0687e77415f3eb218a90f41204eb0f28bf461a84be5cf2abf92f4b11 |

## 待收证

按 [原门禁](../acceptance-report.md) 对同一候选逐项核查。旧报告的历史 PASS 不自动结转。G09–G22、S11 等安装版证据与蚂蚁真实同名出题回执仍缺。全量基线、许可及新的迁移结果须各自取证。仅在 A 放行后实施 [LearnSpace 设计](../../E5.3-B/upgrade-design.md)。历史用户数据是否曾受损仍为 UNKNOWN。
