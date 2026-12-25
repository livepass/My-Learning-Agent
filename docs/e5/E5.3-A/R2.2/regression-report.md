# E5.3-A-R2.2 回归测试报告

## 1. 修复前可复现的失败（受控合成故障）

| 缺陷 | 修复前复现方式 | 修复前结果 | 修复后结果 |
| --- | --- | --- | --- |
| 默认工作区盘符根 | `electron/workspace-path` 之前不存在；旧 `main.js` 对 `documentsDir = "C:\\"` 直接 `join("C:\\", "My Learning Agent")` | 目标为 `C:\My Learning Agent`；无任何拒绝或校验 | `pathShapeRejection("C:\\") === "drive_root"`；选择器拒绝且不调用任何 mkdir，回退 `<userData>/workspace` （A02/A03） |
| 工作区 EPERM 击穿 bootstrap | 旧 `server.ts` 在 bootstrap 中无条件 `ensureDir(paths.workspaceDir)` | 整个 bootstrap reject，settings/courses/learner/recommendations 全部 500；每次请求重试并重复记录 | 选择器注入 EPERM 回退成功；真实后端集成测试 settings/courses/profile/recommendations 200，bootstrap 只成功 1 次（C01–C12） |
| 排空/失败语义（R2.1 冻结项） | — | — | R2.1 已通过，本轮回归无变化（process-fallback 18、pending-writes 11） |
| 课程错误显示 `[object Object]` | 旧 `LearnStartPanel` 把 `CourseErrorRef` 直接插值 `{{message}}` | 渲染 `课程列表读取失败：[object Object]` | 复用 `useCourseErrorText`，显示 `课程列表读取失败：请求失败，请重试。`（D02） |
| learner 500 暴露 `Internal server error` | 旧 `learner-store` 直接返回 `err.message` | 页面显示 `Internal server error` | 500 内部文本被过滤并映射为 `学习档案暂时不可用…` 等友好文案（D01/D10） |

## 2. 新增测试文件与数量

| 测试文件 | 用例 | 组 |
| --- | --- | --- |
| `electron/workspace-path.test.ts` | 27 | A01–A15、B06–B08、诊断脱敏 |
| `apps/learning-agent/src/workspace/workspace-registry.test.ts` | 8 | B01–B05、损坏不被掩盖、恢复 |
| `apps/learning-agent/src/server.workspace-recovery.test.ts` | 6 | C01–C16（真实路由 + 真实存储 + 生产选择器/关闭客户端） |
| `apps/learning-agent/web/src/react/WorkspaceNotice.test.tsx` | 5 | D08/D11/D12（回退/不可用/正常/失败静默/英文） |
| 既有测试补充 | 13 | bootstrap +4（主进程工作区选择与粘性/自定义）、learner-store +3、course-error-text +1、LearnStartPanel +2、TodayPage.courses +3 |

合计新增 4 个测试文件、59 个用例。未删除任何既有测试，未放宽任何断言。

## 3. A–F 组验收矩阵

| 编号 | 项 | 结论 | 证据 |
| --- | --- | --- | --- |
| A01 | 可写 Documents 保持兼容 | PASS | workspace-path A01 |
| A02/A03 | `C:\`/`D:\`/`E:\` 盘符根拒绝且不在根目录调用 mkdir，回退 | PASS | A02/A03（mkdir spy 断言） |
| A04 | Documents 为空/抛错回退 | PASS | A04 |
| A05 | 中文、空格路径可用 | PASS | A05 |
| A06 | 合法非系统盘子目录支持 | PASS | A06（内存 io 合成 `D:\Docs`） |
| A07 | 相对/盘符相对/UNC/设备/根相对拒绝 | PASS | A07 |
| A08 | Documents 或目标为普通文件回退 | PASS | A08 |
| A09/A10 | EPERM / EACCES 回退 | PASS | A09/A10 |
| A11 | EROFS 回退或明确不可用 | PASS | A11 |
| A12 | `.tmp` 子目录创建失败不 500 | PASS | A12 |
| A13 | 越界 junction/symlink 拒绝（工作区与 `.tmp`） | PASS | A13/A13b（真实目录 junction 创建并断言） |
| A14 | 回退目录不可用与核心存储不可用区分 | PASS | A14、integration「workspace unavailable」 |
| A15 | 回退与安装目录重叠拒绝 | PASS | A15 |
| B01–B05 | 历史工作区/会话绑定兼容、不重绑、恢复无重复 | PASS | workspace-registry.test 8 例；registry root mismatch |
| B06 | 回退成功后保持粘性 | PASS | workspace-path B06/B06b；bootstrap sticky test |
| B07 | 显式自定义工作区不被改写 | PASS | workspace-path B07；bootstrap custom env test |
| B08 | 回退不复制/删除/迁移旧文件 | PASS | B08 |
| C01–C05 | EPERM 回退后 settings/courses/profile/recommendations 200 | PASS | server.workspace-recovery（真实 tsx 后端） |
| C06 | 全新数据目录真实空状态 | PASS | `{courses: []}`、recommendations `status` 字段 |
| C07–C09 | 创建/读取/修改课程 | PASS | 集成测试 POST 201、GET、PATCH 200 |
| C10 | 优雅关闭后重启数据保留 | PASS | 生产关闭客户端 → exit 0 → 重启后课程仍在 |
| C11 | 并发 10+ 基础请求、初始化一次 | PASS | 12 并发全部 200；日志 `application bootstrap complete` 仅 1 次 |
| C12 | 多次刷新无重复 500 | PASS | 3 轮刷新全部 200；workspace_initialization_failed 不出现在正常回退日志 |
| C13 | 核心存储不可用不伪造空列表 | PASS | `{error:"storage_unavailable"}` 500；/health 200 |
| C14 | 损坏注册表/课程状态不被掩盖 | PASS | registry/session map `WORKSPACE_REGISTRY_CORRUPT`；`course_corrupt` 非 200，文件未改写 |
| C15 | 无 API Key / 无模型配置基础业务可用 | PASS | 集成配置 apiKey 为空、baseUrl `127.0.0.1:9` |
| C16 | 生产路径链路（选择器 → INNO_WORKSPACE_DIR → runtime → registry） | PASS | 集成测试用 `selectDesktopWorkspace` 结果启动真实后端 |
| D01–D07 | 课程可读错误、空/有数据渲染、档案/建议 | PASS | learner-store、course-error-text、LearnStartPanel、TodayPage 测试 |
| D08 | 工作区降级提示不阻断页面 | PASS | WorkspaceNotice + TodayPage fallback notice 测试 |
| D09 | 重试后旧错误消失 | PASS | TodayPage「课程加载失败」→ 重试 → 错误消失；learner-store 恢复测试 |
| D10 | 不显示内部堆栈/内部错误 | PASS | 断言不含 `Internal server error` / `[object Object]` |
| D11 | 中英文文案完整 | PASS | zh-CN/en 均新增键，locales.test 通过 |
| D12 | light/dark 适配 | PARTIAL | 复用 `mla-notice` 与语义变量（`--inno-border`/`--inno-surface-muted`/`--inno-warning`/`--inno-text-muted`）；真实主题视觉验收 NOT RUN |
| E01–E12 | R2.1 已通过能力回归 | PASS | Electron 158/158、process-fallback 18、pending-writes 11、server.desktop-shutdown 6、depcheck 6 |
| F 系列 | 测试真实性 | PASS | 权限错误通过 io 注入；未改真实 ACL；2 个真实 junction 用例执行（未跳过）；真实后端集成 6 例；随机回环端口；无真实模型调用 |

## 4. 定向测试与类型检查

| 命令 / 范围 | 结果 |
| --- | --- |
| `npx tsc -p electron/tsconfig.json --pretty false`（checkJs） | PASS（0 错误） |
| `npx tsc -p apps/learning-agent/tsconfig.json --noEmit --pretty false` | PASS（0 错误） |
| `npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit --pretty false` | PASS（0 错误） |
| `npx vitest run electron` | 10 文件 / 158 例通过，0 跳过 |
| Electron + 后端定向（workspace-registry、server.workspace-recovery、server.desktop-shutdown、process-fallback、pending-writes） | 15 文件 / 207 例通过 |
| Web 受影响测试（locales、WorkspaceNotice、learner-store、course-error-text、LearnStartPanel、TodayPage 系列、ProfilePage.courses、LearnPage.welcome） | 10 文件 / 119 例通过 |
| `npm run build` | PASS |
| `npm run desktop:doctor` | PASS（版本 0.8.0-alpha.2） |
| `git diff --check` | PASS |

## 5. 最终全量回归

```
npx vitest run --maxWorkers=3 --minWorkers=1
```

| 项 | 值 |
| --- | --- |
| 文件 | 286 通过 / 0 失败 |
| 用例 | 3577 通过 / 3 跳过 / 0 失败 |
| 耗时 | 664.59s（后台运行；日志 `.tmp_repro/r22-full-suite-2.log`，未提交） |
| 历史基线（R2.1） | 282 文件 / 3518 通过 / 3 跳过 / 0 失败 |
| 差异 | +4 文件、+59 用例；跳过数量不变 |

3 个跳过均为环境预存、与本轮无关：`static-serve.test.ts` 两个文件符号链接用例（`file symlinks unavailable (EPERM)`）、`file-store.test.ts` 一个 POSIX 0o600 用例（`skipIf(win32)`）。本轮新增 junction 用例没有跳过。

过程说明：第一次全量回归（11:32:57Z 启动）出现 3 个失败，全部在既有前端 `LearnerProfilePanel.summary.test.tsx` / `KnowledgeFilter.page.test.tsx`，原因是 learner-store 改写时丢失了对普通 `Error("网络中断"/"读取失败")` 文案的保留。修复为「内部/技术错误文本过滤，普通安全 Error 文案保留」后，定向复跑通过，再执行上述第二次全量回归并全部通过。
