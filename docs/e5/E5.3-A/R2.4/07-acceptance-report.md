# E5.3-A-R2.4 0.8.0-alpha.4 验收报告

## 1. 结论摘要

| 任务 | 状态 | 说明 |
| --- | --- | --- |
| P0 基线检查与原版本保护 | DONE | 确认基线 `6ae15973…`；原 Alpha.3 安装包/清单归档到仓库外 `alpha.3-artifacts/`，SHA256 与发布值一致；创建本地分支 `feat/e53-a-r24-alpha4` |
| P1 暗色代码可读性 | DONE | 双槽主题 + 应用主题解析 + 高对比暗色主题；自动化 + 真实 Chromium 截图/计算样式验证 |
| P2 未配置模型提示 | DONE | 前端/后端/pi-runner 预检，独立状态端点，错误分类，0 供应商请求，草稿保留，设置入口，免重启恢复 |
| P3 课程编辑 | DONE | 菜单入口 + 对话框 + PATCH + 全页面刷新；ID/关联数据/重启持久化测试通过 |
| P4 启动性能 | DONE（测量范围内） | T01–T13 计时；ASAR 优化；隔离环境同条件对比；真实冷缓存/Defender 场景无法完整复现，见性能报告 |
| P5 安装包结构 | PARTIAL | 已改 ASAR + 嵌套依赖保护 + 校验脚本；真实安装/升级/卸载耗时 NOT RUN |
| P6 知识点一致性 | DONE（调查+最小修复） | 判定为 B 类重复身份；上下文/提示/精确别名修复；不合并/不迁移历史 |
| P7 完整回归 | DONE | 最终全量 `293` 个测试文件通过：`3631 passed | 0 failed | 3 skipped`；见 `03-regression-report.md` |
| P8 版本与重新打包 | DONE | 版本 `0.8.0-alpha.4`；生成并校验 EXE；见 `06-build-manifest.md` |
| P9 验收文档 | DONE | 本目录 8 份文档 + `assets/` 视觉证据 |

## 2. 真实用户验收正常能力回归

Alpha.3 已通过的真实场景（GitHub 下载安装、首次启动、今日学习/AI 学习/学习档案、课程创建/切换/归档/恢复、计划/阶段/任务、蚂蚁真实模型教学、出题/答题/批改/学习证据、错误答案 23/100 针对性反馈、档案记录知识点/误区/建议、重启保留）本轮未改其数据格式与主流程：

- 课程/计划/任务/会话/学习记录/档案结构未变；课程编辑复用既有 PATCH，仅改 title/description；
- 学习档案、课程、会话接口既有回归套件全部通过（含 E 组历史缺陷）；
- 暗色代码渲染只影响 Markdown 代码块 token 颜色与主题选择，不改变 Markdown 表格/公式/Mermaid 逻辑；
- 未配置模型预检只拦截占位模型；合法本地/免密/已认证模型不拦截；
- 未执行真实模型调用（预算 0），真实模型教学能力需 Skydive 使用本 EXE 复验。

## 3. 关键证据

### P1 视觉与对比度
- 真实 Electron Chromium 渲染真实构建后的前端，合成会话包含两段验收 Python 代码与行内代码。
- `docs/e5/E5.3-A/R2.4/assets/code-light.png`、`code-dark.png`、`code-light-after-switch.png`。
- 计算样式（`code-visual-metrics.json`）：
  - 浅色：代码块背景 `rgb(255,255,255)`，全部 token 最小对比度 **4.57:1**（运算符 `#D73A49`），标识符 `#24292E` 约 14.67:1；行内代码 14.95:1。
  - 深色：代码块背景 `rgb(48,48,48)`，全部 token 最小对比度 **6.22:1**，标识符 `rgb(240,243,246)`；行内代码 9.63:1。
  - 浅→深→浅通过应用 storage 同步路径无刷新切换；回切后最小 4.57:1，与初始浅色 token 颜色一致。
- 截图已人工查看：暗色下 `x`、`y`、`total`、`calculate_sum` 等清晰可读，未出现暗底黑字。

### P2 未配置模型
- `server.model-config.test.ts`：未配置状态端点、课程/档案/历史可用、`POST /api/chat/stream` 与 `/api/chat` 均 409 且耗时 <1s、供应商请求计数 0、会话消息 0、学习记录无作答/证据；切换真实模型后同一进程聊天成功；401 响应不含原始密钥/错误文本；429 返回 `rate_limit` 中文提示。
- `LearningWorkspace.model-config.test.tsx`：提示 <1s、草稿保留、不调用 send、不产生消息、“前往模型设置”可跳转、配置后提示消失并可发送。

### P3 课程编辑
- `CourseDetailPage.edit.test.tsx` 7 项通过；`course-edit-persistence.test.ts` 通过：创建“Python 程序设计”+ 计划/阶段/任务/会话绑定/学习记录（含题目/作答/评分），PATCH 改为“Python 程序设计基础”+ 新描述后刷新及新 store 实例重启读取：`course_id` 不变、仅 1 门课程、计划/阶段/任务/绑定/学习记录字节一致、计数 1/1/1。

### P6 知识点一致性
- `concept-consistency.test.ts` 8 项通过；判定 B 类，详见 `05-concept-consistency-report.md`。

## 4. 启动/安装性能摘要

- 同源 `asar=false` 包：全新 profile 首次启动在 T05 观察到 29.8s（超过 30s 窗口），后续 3 次 T13 约 6.08–6.24s；`resources/app` 18,538 个文件。
- 最终 `asar=true` 包：见 `04-performance-report.md` 第 4/5 节（最终 `asar=true` 包全新 profile 首次 T13=4,605ms（T05=3,545ms），同一 profile 3 次后续 T13=4,430/4,195/4,391ms（中位数 4,391ms），较 `asar=false` 后续中位数 6,220ms 改善 29.4%，较冷首次 T05 29,760ms 改善 88.1%）。
- 真实安装器安装耗时/70% 停留：**NOT RUN**；仅完成包结构与文件数量级优化及依赖闭包/归档完整性校验。

## 5. 停止边界遵守情况

- 未读取/输出/复制真实 API Key；未调用真实模型 API（0 次）；未修改真实用户学习数据；未在当前真实用户账户下安装/卸载应用；未删除 Alpha.3 安装包；未修改系统安全设置/权限；未执行历史危险脚本；未合并到 main；未 push 远程；未发布 GitHub Release；未开始 E5.3-B。
- 当前分支：`feat/e53-a-r24-alpha4`；构建 commit：`cff1866`（源码/测试/版本/文档/脚本，构建前已跟踪文件干净）；构建后回填文档提交见 `git log`（仅文档、`scripts/desktop-smoke.mjs` 工具修复与 `MarkdownArtifact.test.tsx` 测试超时上限调整，不改生产代码/安装包内容）。
- 最终 EXE 绝对路径：`D:\wo\code\MLA-Build-alpha.3-6ae1597\source\dist-electron\My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe`。
- 最终 EXE 大小：165,397,150 字节（157.7 MiB）。
- 最终 EXE SHA256：`e9b7e2eec9eb7c23275b7d56161797fa7090473f5de2ee2b5619c896ada23be1`。

## 6. 未解决问题 / NOT RUN

1. 真实 Windows 安装、覆盖升级、卸载、重装保留数据的生命周期验收：**NOT RUN**（缺系统级隔离环境且禁止当前账户自动安装/卸载），需 Skydive 使用本 EXE 执行。
2. 真实桌面窗口全流程验收（含真实 GPU、真实窗口主题切换、菜单交互）：本轮仅隔离 Chromium 渲染 + 自动化 DOM 验证；完整桌面验收 **NOT RUN**。
3. 真实模型 API 教学/出题/评分回归：**NOT RUN（预算 0）**；由后续使用蚂蚁模型验证。
4. 安装耗时/70% 停留的实际改善秒数：**NOT RUN**；仅给出包结构/文件数/归档条目与启动测量证据，不宣称未实测的安装耗时。
5. 真实用户“变量 / Python 变量”历史两条状态未自动合并（按禁止项要求）；后续如需清理需独立迁移方案与用户确认。
6. 语义不同措辞仍可能产生新 concept_id（精确哈希设计限制）；本轮只降低新重复风险，不做相似度合并。
