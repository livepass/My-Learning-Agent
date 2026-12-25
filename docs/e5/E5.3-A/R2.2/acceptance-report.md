# E5.3-A-R2.2 验收报告（0.8.0-alpha.2）

## 1. 工程结论

| 项 | 结论 |
| --- | --- |
| E5.3-A-R2.2 仓库工程 | **PASS**（两个已确认 P0 缺陷已修复，受控合成故障复现→修复→真实后端集成→全量回归通过） |
| Alpha.2 仓库工程 | **PASS**（类型检查、Electron 158/158、全量 286 文件 3577 通过 / 3 预存跳过 / 0 失败、生产构建、desktop:doctor、git diff --check） |
| Windows 安装包构建 | **PASS**（`My-Learning-Agent-Setup-0.8.0-alpha.2-x64.exe`，177,839,679 字节，SHA256 `f4fb44a6…`，`NotSigned`，verify 通过） |
| 独立 Windows 生命周期验收 | **NOT RUN**（无独立授权环境；本账户禁止启动/安装/卸载） |
| E5.3-A 整体 | **PARTIAL** |
| E5.3-B | **NOT STARTED** |
| 真实模型调用 | **0** |
| 历史真实用户数据损失 | **UNKNOWN** |

## 2. 已解决的问题

1. **默认工作区盘符根/不可写导致全部学习接口 500**：`electron/workspace-path.js` 拒绝盘符根、盘符相对、相对/根相对、UNC/设备、普通文件、链接/junction 及受保护位置；真实探测写入（仅在已校验工作区及 `.tmp` 内用排他探测文件）；失败回退 `<userData>/workspace`；回退选择持久化且粘性；显式自定义工作区不被覆盖。
2. **后端初始化故障隔离**：工作区初始化失败不再击穿 bootstrap；核心接口（settings/courses/learner profile/recommendations）保持 200；核心存储失败返回结构化 `storage_unavailable`（非空成功）并带 1 秒失败冷却与恢复重试；工作区相关路由返回 503 `workspace_unavailable`；日志脱敏且不刷屏。
3. **历史工作区与会话绑定保护**：`registry.json` 记录 `workspaceRoot`；根变化时不重写注册表、不把旧相对路径重新解释到新目录；旧条目/绑定保留；损坏注册表/会话映射/课程状态不被掩盖。
4. **前端错误显示**：`LearnStartPanel` 复用 `useCourseErrorText`，不再出现 `[object Object]`；learner-store 不暴露 `Internal server error` 等技术文本并映射稳定错误码；新增非阻断工作区提示（中英文）与更清晰的课程/档案错误文案。
5. **版本区分**：统一升级为 `0.8.0-alpha.2`；安装包文件名 `My-Learning-Agent-Setup-0.8.0-alpha.2-x64.exe`；旧 alpha.1 安装包及构建证据保留在 `dist-electron/` 与 `dist-electron/history/0.8.0-alpha.1-3a86fb76/`。

## 3. 未解决 / 未验证

- 用户机器上 Windows 文档目录为何返回盘符根、EPERM 的具体系统来源：**UNKNOWN**（见 root-cause.md §4）。
- 真实 Windows 安装、首次启动、文档目录异常真实环境、今日学习/AI 学习/学习档案界面、正常退出、重启持久化、alpha.1 → alpha.2 升级安装、卸载重装数据保留：**NOT RUN**。
- light/dark 主题下工作区提示的真实视觉验收：**NOT RUN**（已复用现有语义样式与变量）。
- 内容检查盲区同 build-manifest.md §4。

## 4. 独立 Windows 验收待办（最小清单）

1. 既有、另行授权的独立 Windows VM 或系统级隔离测试账户（隔离注册表、快捷方式、`%APPDATA%`、`Program Files`）；不在本机当前账户执行。
2. 核对安装包 SHA256 = `f4fb44a69b820d5d5c598fa7bd21caeb8705d51e5c040c755ffca884d68971fd`、`NotSigned`。
3. 在「Documents 正常」「Documents 为盘符根 / 只读 / 不可写」两类环境分别安装并启动：
   - 正常：使用 `<Documents>\My Learning Agent`；今日学习、AI 学习、学习档案、下一步建议正常；
   - 异常：自动回退 `<userData>\workspace`，显示非阻断提示「文档目录暂时不可用，已使用应用专属工作区。」；四个基础接口 200；`/api/workspace/status` 显示 `fallbackActive: true`；不在盘符根创建目录。
4. 首次进入今日学习：无 500、无 `[object Object]`、无 `Internal server error`；新建课程、刷新、重启后课程仍在。
5. 真实 alpha.1 → alpha.2 覆盖安装：用户数据目录身份不变（`%APPDATA%\My Learning Agent`），既有合成数据保留。
6. 退出（R2.1 能力）：连续 3 次正常退出各 <10 s，`outcome=clean (clean)`、端口释放、无残留。
7. 卸载重装：程序目录移除、用户数据保留、重装后数据恢复。
8. 脱敏截图与命令输出存入 `docs/e5/E5.3-A/assets/`（本轮未产生真实窗口截图）。

## 5. 是否达到重新申请候选冻结条件

- 代码、测试、版本、文档与 alpha.2 安装包在仓库侧已完整并通过工程验证；两个已确认 P0 缺陷有修复前复现与修复后证据。
- 由于独立 Windows 实际安装/启动/升级验收为 NOT RUN，**建议申请候选冻结供独立复核与隔离环境验收**，在此之前不得把真实 Windows 行为记为 PASS；E5.3-A 保持 PARTIAL。
