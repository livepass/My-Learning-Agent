# LearnSpace Beta.1（`0.8.0-beta.1`）升级与迁移说明

## 1. 正式统一的 Windows 安装身份与运行目录

| 项目 | 旧版 Alpha（`<= 0.8.0-alpha.6`） | LearnSpace Beta.1（`0.8.0-beta.1`） |
| --- | --- | --- |
| 应用名 / 快捷方式 / 主程序 | `My Learning Agent` / `My Learning Agent.exe` | `LearnSpace` / `LearnSpace.exe` |
| `appId` / `AppUserModelId` | `com.mylearningagent.desktop` | `com.learnspace.desktop` |
| NSIS 安装包名 | `My-Learning-Agent-Setup-<version>-x64.exe` | `LearnSpace-Setup-0.8.0-beta.1-x64.exe` |
| 卸载项 GUID（`HKCU`） | `07fc62f6-4396-5e45-9e6e-1077ee916183` | 与旧版不同的新 GUID（由 `com.learnspace.desktop` 派生） |
| 安装目录 | `%LOCALAPPDATA%\Programs\My Learning Agent` | `%LOCALAPPDATA%\Programs\LearnSpace` |
| 用户数据目录 | `%APPDATA%\My Learning Agent` | `%APPDATA%\LearnSpace` |

`deleteAppDataOnUninstall` 保持为 `false`。因为 `appId` 已正式切换为 `com.learnspace.desktop`，Beta.1 与旧版 `"My Learning Agent"` 在 Windows 中是两个独立安装项，不会静默覆盖或删除旧目录。

## 2. 从旧版 `My Learning Agent` 一次性校验迁移

1. **前置条件**：首次启动 `LearnSpace` 前请先完全退出旧版 `My Learning Agent`。如果检测到旧版进程或 `*.lock` / `*.writer.lock` 锁文件，迁移会暂停并提示重试或退出。
2. **显式确认**：`LearnSpace` 在检测到 `%APPDATA%\My Learning Agent` 含有有效配置或学习数据且 `%APPDATA%\LearnSpace` 仍为空时，会弹窗询问“迁移旧版数据”或“全新开始（暂不迁移）”。**不会**在后台静默认领或修改旧目录。
3. **白名单只读复制与双校验**：
   - 复制：`config/`、`data/`（排除 `data/log/` 与锁/临时文件，保留 SQLite 及 `-wal`/`-shm`）、`skills/`、默认内部 `workspace/`（外部自定义工作区只保留引用），以及允许列表内的 `ui-state.json` 字段。
   - 排除：Chromium 缓存、`Local Storage`、`Session Storage`、`IndexedDB`、`lockfile` 等浏览器状态。
   - 校验：逐文件核对字节大小与 SHA-256，并回读比对 provider IDs、课程 IDs、活动计划 IDs、会话绑定、资料绑定、L2 `manifest.jsonl` 来源及原始文件哈希。
   - 原子提交：写入 `migration-journal.json`（`phase: "committing"`）后重命名提交，完成后生成不含用户名、路径、API Key 或课程标题的脱敏标记 `learnspace-migration.json`。
4. **冲突与异常**：若新旧两个目录都非空，拒绝合并并保持两目录各自独立；若路径存在符号链接、联接点（junction）或互相包含，直接拒绝迁移。
5. **迁移后须知**：
   - 浏览器本地存储中的主题和语言偏好需在 `LearnSpace` 设置中重新选择；
   - 若存在系统级加密凭据，可能需要重新输入；
   - 在 `LearnSpace` 中确认课程与资料完整后，请在 Windows “已安装的应用”中**手动卸载**旧版 `My Learning Agent`。

## 3. 保留为技术债的内部标识

为避免破坏现有脚本、测试契约与本地存储键，以下内部标识保持不变：npm 包名 `my-learning-agent`、`my-learning-agent-web`、环境变量前缀 `INNO_*`、渲染桥接对象 `window.innoDesktop`、前端偏好键 `inno.theme` / `inno.locale` 以及上游 MIT `LICENSE` 原文。
