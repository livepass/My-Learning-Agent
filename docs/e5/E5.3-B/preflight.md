# LearnSpace 准备分支 · 离线预检

基线 `5051010`，运行时代码与 Alpha.5 相同。分支 `prep/e53-a-host-learnspace`。**当前为 E5.3-A 收尾证据，不是 E5.3-B 放行或 Beta 安装包**。对应[宿主机复核](../E5.3-A/Alpha.5/host-review.md)及[升级设计](upgrade-design.md)。

## 1. 原作者许可检查

**原包项目许可交付检查 FAIL。** 检查冻结 EXE 的 7-Zip 文件列表与嵌入的 app.asar，归档与本地解包目录一致。可见 Electron、Chromium 和部分依赖许可；未找到根 LICENSE 的分发副本，app.asar 中未找到原作者版权行。仅记录包装检查结果，不作法律结论。没有修改已发布的文件。

**后续目录构建 PASS。** package.json 的 extraResources 增加从项目 LICENSE 到 resources/LICENSE.txt 的复制。scripts/after-pack.cjs 与 scripts/desktop-verify-win.mjs 复用 scripts/project-license.cjs。校验仓库 MIT 全文与 Inno Agent Contributors 署名的规范化摘要，再逐字节校验副本。原包缺件被拒绝，新目录通过。若确有许可证变更应先人工审核，不得为通过测试直接换摘要。

- 新目录 resources/LICENSE.txt 为 1101 字节，SHA-256 `0f85ea6f927238f72fdba58937d847dcb0b34ee5599437595216aba6217ca553`，与仓库原件一致。
- 原安装器内和目录试包的 app.asar 均为 234313194 字节，SHA-256 `d3a99278338929e3b8183bd29555e000d2609bad1022514778cf4e6e9151be13`。许可单独复制，未更换应用归档。运行依赖检查在 20143 项归档中核对打包 importer 的 23 个说明符，均解析到嵌套 highlight.js 10.7.3。
- 仅使用本地 Electron 目录与 --dir 验证，不编辑 PE 名称或签名，不运行、不安装目录包。保留了本地 Electron 分发目录的 default_app.asar。构建工具报告多余依赖和重复依赖提示，退出码 0。未对未来 NSIS 成品做结论，发布前须从新安装程序中提取核对，另外审查第三方声明。

## 2. 名称与升级身份预演

**内存预演 PASS，实际升级 NOT RUN。** scripts/learnspace-preview.test.cjs 仅使用当前配置的内存副本和锁定版本的 electron-builder 解析规则。验证 LearnSpace.exe、LearnSpace-Setup-0.8.0-beta.1-x64.exe 的预期名称，以及维持 com.mylearningagent.desktop 时推导的 NSIS 标识一致。负向对照更换 appId 后标识不同。实际名称、快捷方式、卸载键及覆盖升级仍须独立核验。未给运行时切换名称，未写入注册表。

## 3. 两门同名课程的合成数据可移植性

**限定夹具 PASS，正式迁移 NOT RUN。** 在 learning-event-course-isolation.test.ts 中使用真实 CourseStore、注册的学习工具和全新临时目录创建两门课、一份计划、两个空会话文件与绑定、两个同名概念、两个同文误区和四个账本事件。只复制本测试生成的 courses、sessions、learner 子树至含中文、空格和 LearnSpace 的新路径，排除 .writer.lock。回读比对完整课程状态、计划、绑定、账本、知识状态和误区，在副本添加课程并验证原课程状态及原账本不变。

这不能替代聊天正文、附件、真实工作区、L2/L3、配置、凭据、语言、主题或冲突/故障恢复验证。未把已验收的宿主机合成资料复制给试验。现有 electron/desktop-runtime.js 的 importLegacyHome 面向旧 Inno 数据，备份配置、递归复制 config/data/skills，不负责 ui-state、用户工作区、目标完整性或数据版本验证，不能直接作为新版本升级流程。

## 实际执行

下面是本次核心命令。使用独立临时环境，重定向用户、配置、缓存和 TEMP 等变量，npm 离线。$dest 指向新建的独立输出，$runtime 指向仓库 node_modules/electron/dist。未改 dist-electron 的发布文件。

```powershell
node --test scripts/learnspace-preview.test.cjs scripts/project-license.test.cjs
node node_modules/typescript/bin/tsc --noEmit -p apps/learning-agent/tsconfig.json
node node_modules/vitest/vitest.mjs run --maxWorkers=2 learning-event-course-isolation.test.ts concept-course-isolation.test.ts server.e51-r1-action-gate.test.ts server.e52-b3p4-user-loop.test.ts question-service.test.ts answer-service.test.ts electron/desktop-runtime.test.ts electron/workspace-path.test.ts electron/sandbox.test.ts
npm.cmd run build
node node_modules/electron-builder/cli.js --win --x64 --dir --publish never "--config.directories.output=$dest" "--config.electronDist=$runtime" --config.win.signAndEditExecutable=false
```

- Node 3/3，Vitest 9 文件 177/177，0 跳过，43.36 秒。合计 180 项，不与前次 464 项或更早的 654 项相加。后端 tsc --noEmit 与 npm run build 通过。
- 本地验收日志位于构建父目录下的 ls-preflight-db419e73abe54936b52859fff5644ced/accept.log，SHA-256 `abf2e70bc1883e3832047f7beb750989374b3da49b82f0f0fa800f2d3b8336ba`。目录试包在 ls-preflight-8251e577ac35446f98133c320c69cc7e/dir-only 下，仅供检查。
- 下一步使用已授权的独立 Windows 环境和原 Alpha.5 的空白合成根核对 G09–G22、S11 与补充项，已有真实同名样例无需重复计费。未获准的真实调用不执行。正式更名和迁移的验收应在 A 放行之后另用新候选进行。
