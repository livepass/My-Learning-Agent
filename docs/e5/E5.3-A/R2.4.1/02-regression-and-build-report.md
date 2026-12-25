# E5.3-A-R2.4.1 回归与 Alpha.4 最终候选包构建报告

## 1. 验证环境与基线

- 工作区：`D:\wo\code\MLA-Build-alpha.3-6ae1597\source`
- 分支：`feat/e53-a-r24-alpha4`
- 起始 HEAD：`ba05f08`（保留，不重写历史）
- 版本：`0.8.0-alpha.4`（根 / 后端 / 前端 `package.json` 与 `package-lock.json` 保持）
- 旧 Alpha.4 候选包（Codex 复核对象）已归档到 `D:\wo\code\MLA-Build-alpha.3-6ae1597\alpha.4-r24-pre-fix-artifacts\`：
  - `My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe`（165,397,150 字节）
  - SHA-256：`e9b7e2eec9eb7c23275b7d56161797fa7090473f5de2ee2b5619c896ada23be1`
  - 同目录保留旧 `blockmap`、`SHA256SUMS.txt`、`build-manifest.json`、`latest.yml`
- Alpha.3 原始归档未改动：`D:\wo\code\MLA-Build-alpha.3-6ae1597\alpha.3-artifacts\`（SHA-256 `9c4cebf53ee41615cab6279b7a8fc71485afc4ac32c6a1feac3595d82046f9a3`）。

## 2. 类型检查、构建与测试

- `npx tsc -p electron/tsconfig.json --noEmit`：通过
- `npx tsc -p apps/learning-agent/tsconfig.json --noEmit`：通过
- `npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit`：通过
- `npm run build`：通过（后端 tsc + 前端 tsc + Vite 构建）
- `npx vitest run`（全量）：`294 passed` 测试文件，`3642 passed | 3 skipped | 0 failed`，耗时 557.24s
  - 相对 R2.4 基线（`293 files / 3631 passed | 3 skipped | 0 failed`）：新增 1 个测试文件、+11 项测试
  - 新增用例：F07–F17 共 11 项；既有 F05 / BF09 仅按新契约补齐执行会话夹具与课程归属断言，未删除或放宽断言
- 定向测试：
  - `concept-course-isolation.test.ts`：11 passed
  - `memory/learner` 全目录：20 files / 263 passed
  - 相关回归（`e52-b1-targets`、`teaching-entry-agent`、`course-learning-context`、课程编辑持久化与 UI、代码主题、模型配置前后端）：8 files / 47 passed
- 真实模型 API 调用：`0` 次（全部使用本地合成数据/桩 Provider）。

## 3. 源码提交与构建状态

- 源码/测试/文档提交（构建 commit）：``08b80eeec26d05b80d77f190055b8316d4edc7ed``
- 构建前工作区：已跟踪文件干净（`git status --porcelain` 为空；仅忽略产物）
- 构建命令：`npm run desktop:dist:win`
- 校验命令：`npm run desktop:verify:win`
- 构建时间（UTC）：`2026-12-25T13:09:07Z` → `2026-12-25T13:15:43Z`
- 构建后回填文档提交（最终 HEAD）：`本文档回填提交（本报告所在提交，最终 HEAD 见 `git log -1` 与交付报告）`

## 4. 新安装包

- 路径：`D:\wo\code\MLA-Build-alpha.3-6ae1597\source\dist-electron\My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe`
- 文件大小：`165,400,294` 字节（`157.7` MiB）
- SHA-256：``b4b0f9522a3873e6e1f2c41118e8c649b73c56a2fdfdfb79f4ae125359a9f210``
- VersionInfo：ProductVersion / FileVersion 均为 `0.8.0-alpha.4`（校验输出：`ProductVersion=0.8.0-alpha.4`、`FileVersion=0.8.0-alpha.4`（VersionInfo；安装时间 `2026-12-25T13:15:41.475Z`））
- 签名状态：`NotSigned`
- 独立重新计算 SHA-256 与 `dist-electron/SHA256SUMS.txt`、`dist-electron/build-manifest.json` 一致：一致（`sha256sum` 与 `Get-FileHash -Algorithm SHA256` 均为 `b4b0f9522a3873e6e1f2c41118e8c649b73c56a2fdfdfb79f4ae125359a9f210`）
- 安装包内 ASAR 包含修复后的生产代码：通过 —— `app.asar`（20,143 条目，较旧包 +2）内 `apps/learning-agent/dist/memory/learner/learner-tools.js` 与本地构建产物 SHA-256 一致（`b2dcbcd1858c8620dd6df8fb9392588fed37e249583693118291f3c59a115223`），包含作用域解析与 `CONCEPT_SESSION_CHANGED`；新增 `concept-scope-error.js` 在包内；`apps/learning-agent/dist/server.js` 与本地一致
- 依赖闭包校验：``dependency closure: OK — 23 highlight.js specifier(s) resolved from the packaged importer to nested highlight.js@10.7.3 (root highlight.js@10.7.3 present, not used); synthetic highlight 199 bytes [asar: 20143 entries]``
- 归档内无旧 EXE、临时目录、测试日志、用户配置/学习数据：通过 —— `desktop:verify:win` 报「未发现密钥、用户数据或开发目录」；归档内无 `.tmp`、无本项目文档、无旧 EXE、无本项目测试文件、无用户 `config.json`；`app.asar.unpacked` 仅 103 个运行所需解包文件；依赖包自带文件保持上游原样

## 5. 未执行项（NOT RUN）与后续

- 真实 Windows 安装、覆盖升级、卸载、重装数据保留：**NOT RUN**（安全边界禁止在当前真实账户执行；需 Skydive 使用最终候选 EXE 在隔离环境验收）
- 真实桌面窗口全流程与真实蚂蚁模型教学/出题/批改回归：**NOT RUN**（真实模型调用预算为 0）
- 真实用户历史「变量 / Python 变量」等既有重复知识点未自动合并或迁移（按任务边界保留原数据；后续通过课程上下文与稳定 ID 降低新增重复）
- 是否具备交给 Skydive 独立桌面验收条件：**具备**。P0 阻断缺陷已复现、修复并通过真实工具回归、全量测试、类型检查、构建与安装包验证；可交由 Skydive 使用新候选 EXE 在隔离环境执行真实 Windows 安装/升级/卸载与真实模型验收（这些项目本轮按边界标记 NOT RUN）
