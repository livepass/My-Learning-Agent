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

- 源码/测试/文档提交（构建 commit）：`{{BUILD_COMMIT}}`
- 构建前工作区：已跟踪文件干净（`git status --porcelain` 为空；仅忽略产物）
- 构建命令：`npm run desktop:dist:win`
- 校验命令：`npm run desktop:verify:win`
- 构建时间（UTC）：`{{BUILD_START_UTC}}` → `{{BUILD_END_UTC}}`
- 构建后回填文档提交（最终 HEAD）：`{{FINAL_HEAD}}`

## 4. 新安装包

- 路径：`D:\wo\code\MLA-Build-alpha.3-6ae1597\source\dist-electron\My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe`
- 文件大小：`{{NEW_BYTES}}` 字节（`{{NEW_MIB}}` MiB）
- SHA-256：`{{NEW_SHA256}}`
- VersionInfo：ProductVersion / FileVersion 均为 `0.8.0-alpha.4`（校验输出：{{PE_VERSION_CHECK}}）
- 签名状态：`NotSigned`
- 独立重新计算 SHA-256 与 `dist-electron/SHA256SUMS.txt`、`dist-electron/build-manifest.json` 一致：{{HASH_CHECK}}
- 安装包内 ASAR 包含修复后的生产代码：{{ASAR_VERIFY}}
- 依赖闭包校验：`{{DEPCHECK_RESULT}}`
- 归档内无旧 EXE、临时目录、测试日志、用户配置/学习数据：{{HYGIENE_CHECK}}

## 5. 未执行项（NOT RUN）与后续

- 真实 Windows 安装、覆盖升级、卸载、重装数据保留：**NOT RUN**（安全边界禁止在当前真实账户执行；需 Skydive 使用最终候选 EXE 在隔离环境验收）
- 真实桌面窗口全流程与真实蚂蚁模型教学/出题/批改回归：**NOT RUN**（真实模型调用预算为 0）
- 真实用户历史「变量 / Python 变量」等既有重复知识点未自动合并或迁移（按任务边界保留原数据；后续通过课程上下文与稳定 ID 降低新增重复）
- 是否具备交给 Skydive 独立桌面验收条件：{{SKYDIVE_READINESS}}
