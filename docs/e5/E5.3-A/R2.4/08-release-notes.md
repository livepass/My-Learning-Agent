# My Learning Agent 0.8.0-alpha.4 发布说明

> 内部 Windows Alpha 包；**未签名**，安装/启动/退出/卸载的真实验收仍需在独立隔离 Windows 环境完成（由 Skydive 使用本包执行）。真实模型 API 调用预算：0。

## 主要修复

- **暗色主题代码可读性**：修复 Python 代码块中标识符接近黑色的问题；浅色使用 `github-light`，深色使用 `github-dark-high-contrast`，跟随应用主题（`data-theme` / `html.dark`）而非操作系统主题；已有历史消息与流式输出在切换主题后立即更新；行内代码、代码块背景与复制/下载/换行/滚动保持正常。
- **未配置模型提示**：首次安装未配置模型时，发送学习消息会在 1 秒内提示「尚未配置 AI 模型，请先完成模型设置后再开始学习。」并提供「前往模型设置」按钮；不会请求占位地址或外部供应商，不触发重试，不生成虚假助手回复、评分或学习证据，保留输入草稿；完成配置后无需重启即可继续。API Key 无效、网络失败、超时、频率限制、模型不可用、服务商错误分别给出中文分类提示，不泄露密钥、请求头或堆栈。
- **课程编辑**：课程详情页「课程管理」新增「编辑课程」，可修改课程名称和说明；沿用既有 `PATCH /api/courses/:id`，不改变 `course_id`，不重建课程，不丢失计划、阶段、任务、会话、评分或知识证据；保存后同步刷新今日学习、课程列表/详情、AI 学习课程选择器、会话关联课程与学习档案筛选；归档课程保持只读。
- **启动性能**：新增 T01–T13 脱敏分阶段计时；应用打包改为 ASAR 单归档，同条件测量首次/后续启动均显著缩短（详见 `04-performance-report.md`）。
- **安装包结构**：由约 1.8 万个散落小文件改为 `app.asar` + 少量 native 解包文件（见 `06-build-manifest.md`）；保留嵌套 `highlight.js@10.7.3` 硬校验与全部运行时依赖。
- **知识点一致性**：确认「变量 6% / Python 变量 9%」为同一课程下的重复 `concept_id`（B 类），原因是精确字符串哈希 + 模型工具用新措辞自由创建 ID；已在原有身份体系内通过上下文显式 ID、提示/工具复用契约、精确显示名别名解析做最小修复；未合并、删除或重写历史学习数据。

## 兼容性与数据

- 数据目录与配置格式不变：`%APPDATA%\My Learning Agent\config\config.json`、`data\`、`ui-state.json`。
- 升级不会修改或删除既有课程、计划、任务、会话、评分、档案与历史证据。
- Alpha.3 安装包与清单已单独保留归档；本版不修改 Alpha.3 Git 标签或 GitHub Release。

## 已知边界

- 本版仍为内部 Alpha，安装包未签名；Windows SmartScreen 可能提示。
- 真实 Windows 安装/覆盖升级/卸载生命周期与真实桌面交互验收本轮为 NOT RUN（缺少系统级隔离环境，且禁止在当前真实用户账户下自动安装/卸载）；由后续独立验收执行。
- 安装耗时改善来自包结构从 ~18k 小文件到单 ASAR 归档的测量与结构证据；真实安装器耗时未在本轮实测。
- 启动耗时测量在隔离临时配置目录、无 GPU 测试会话中进行；真实用户首次启动的 Windows Defender 冷扫描耗时无法在此环境完整复现，目标（首次 ≤20s、后续 ≤10s）在测量环境中已满足。
- 语义相同但措辞不同的知识点仍可能形成不同 `concept_id`；本轮不按文本相似度合并。
- 真实模型 API 调用次数为 0；评分/错误分类使用本地合成 Provider 验证。

## 校验

- 安装包：`dist-electron/My-Learning-Agent-Setup-0.8.0-alpha.4-x64.exe`
- 版本：`0.8.0-alpha.4`（ProductVersion / FileVersion 见 `06-build-manifest.md`）
- SHA256：`e9b7e2eec9eb7c23275b7d56161797fa7090473f5de2ee2b5619c896ada23be1`
- 构建清单：`dist-electron/build-manifest.json`、`dist-electron/SHA256SUMS.txt`
- 详细验收：`docs/e5/E5.3-A/R2.4/07-acceptance-report.md`
