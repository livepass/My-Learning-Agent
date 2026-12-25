# E5.3-A-R2.2 工作区选择、安全回退与数据保护

## 1. 原策略与新策略

原策略（0.8.0-alpha.1）：`join(app.getPath("documents"), "My Learning Agent")`，异常时保留 `innoHome`；不做任何路径校验或写入验证；后端无条件 `ensureDir(paths.workspaceDir)` 并初始化 `WorkspaceRegistry`。

新策略（0.8.0-alpha.2）：由 **单一所有者** `electron/workspace-path.js` 的 `selectDesktopWorkspace()` 决定最终工作区，结果通过 `INNO_WORKSPACE_DIR` 传给后端；后端不再自行选择第二个路径。

```
sandbox 运行 → sandboxPlan.workspace（沙箱布局已校验）
显式自定义（INNO_DESKTOP_WORKSPACE_DIR / INNO_WORKSPACE_DIR）→ 校验后使用；不可用则报 unavailable，不静默改写
上次选择为 user_data_fallback → 继续使用 <userData>/workspace（粘性，不回跳到 Documents）
否则 → Documents 候选（上次 documents 路径优先，其次 <Documents>/My Learning Agent）
       不可用 → <userData>/workspace
       仍不可用 → source=unavailable（后端以 INNO_WORKSPACE_UNAVAILABLE=1 启动，核心数据仍可用）
```

选择结果写入主进程拥有的 `ui-state.json` 的 `workspace: { kind, path }`（单一写者；不写 `config.json`，不新增平行注册表，不保存凭据）。

## 2. 非法路径拒绝（不依赖路径字符串是否含 Documents/文档）

`pathShapeRejection` 拒绝：空字符串、NUL、UNC/设备路径（`\\server`、`\\?\`、`\\.\`）、Windows 根相对路径（`\foo`、`/foo`）、盘符相对（`D:docs`）、盘符根（`C:\`、`D:\`、`E:\`）、非法字符、相对路径、`..` 段。

目录与位置校验：

- Documents 父目录必须存在、是真实目录、`lstat` 非符号链接、`realpath` 与自身一致；否则拒绝（`documents_not_directory` / `documents_unsafe_link` / `documents_unavailable`）。
- Documents 不得等于用户主目录、不得与安装目录 / resources / appPath / 进程 cwd 重叠（`documents_is_home` / `documents_forbidden_location`）。
- 目标工作区必须在 Documents 内（或等于校验后的显式自定义路径）；目标若已存在必须是真实目录（普通文件 → `workspace_target_is_file`；链接/junction → `workspace_target_unsafe` / `UNSAFE_LINK`）；不存在时最近已存在祖先必须是真实目录且链路无链接。
- 回退目录 `<userData>/workspace`：userData 必须为真实目录（非链接、非盘符根、非主目录根），目标不得与安装目录 / resources / appPath / cwd 重叠（`fallback_forbidden_location`）。
- 中文、空格、非 ASCII 路径与合法的非系统盘子目录（如 `D:\Docs`）均正常接受。

## 3. 真正验证可用性（不是 existsSync/accessSync/前缀匹配）

`probeAndCreateWorkspace` 在目标目录内：

1. `mkdirSync(target, {recursive:true})`（捕获 EPERM/EACCES/EROFS/ENOTDIR/ENOENT/EINVAL/EEXIST 等，映射为 `stage` + `errorCode`）；
2. 复核目标为真实目录且无链接；
3. 创建并复核 `.tmp` 子目录（WorkspaceRegistry 需要）；
4. 在目标目录与 `.tmp` 内各创建**唯一、排他（wx）**的探测文件 `.inno-workspace-probe-<pid>-<random>.tmp`，写入后仅删除本轮自己创建的文件；不覆盖现有文件、不递归删除、不在 Documents 根或磁盘根做写测试。

探测文件只存在于本应用已校验的目录内。诊断仅返回类别与错误码（如 `stage=create_workspace error_code=EPERM`），不包含完整路径或用户名。

## 4. 写入失败与回退矩阵

| 情况 | 结果 |
| --- | --- |
| Documents 返回 `C:\` / `D:\` / `E:\` | 拒绝（`drive_root`），**不在盘符根调用 mkdir**，回退 `<userData>/workspace` |
| Documents 为空 / 解析抛错 / 相对 / 盘符相对 / UNC / 设备 | 拒绝，回退 |
| Documents 为普通文件 | `documents_not_directory`，回退 |
| 创建 Documents 工作区 EPERM / EACCES / EROFS | `workspace_create_failed`（error_code 保留），回退 |
| 工作区已存在但 `.tmp` 创建失败 | `workspace_tmp_failed`，回退 |
| 工作区或 `.tmp` 是 junction/symlink | `UNSAFE_LINK`，回退 |
| 回退目录也不可用 | `source=unavailable`，workspaceDir=null；后端标记工作区不可用，核心数据接口仍可用 |
| 显式自定义工作区不可用 | `source=unavailable`，不静默改写用户选择 |

## 5. 历史工作区与会话绑定保护（P0-02）

`apps/learning-agent/src/workspace/workspace-registry.ts`：

- `registry.json` 增加 `workspaceRoot` 记录相对路径（`.tmp` / `.pub`）创建时所基于的根；新建或旧版（无该字段）首次 bootstrap 时写入，保留原有 `workspaces` 条目与会话绑定文件 `data/sessions/workspaces.json`，不重建、不清空。
- 当记录的 `workspaceRoot` 与本次工作区根不同（例如历史 Documents 工作区不可用后桌面回退到 `<userData>/workspace`）：**不修改 registry.json**，不把历史相对路径重新解释到新的空目录；`resolveWorkspaceDir()` 仍按记录的旧根解析，历史会话继续指向原物理目录（若旧目录不可访问，相关操作得到明确的不可用/失败，而不是悄悄写入新目录）。
- `ensureBootstrapped()` 幂等：成功后再次调用直接返回，不重新 mkdir、不重写文件（二次初始化不会重新触发相同故障）。
- 损坏的 `registry.json` / `sessions/workspaces.json` 通过 `readJsonStrictSync` 抛出 `WORKSPACE_REGISTRY_CORRUPT` / `WORKSPACE_SESSION_MAP_CORRUPT`，不会被当作空默认值覆盖（后端标记工作区不可用并记录 `workspaceCode`，核心数据不受影响）。
- `markUnavailable()` 后：`resolveWorkspaceDir()` 返回 null、`bindSession()` 返回 false，`ensureBootstrapped()` 抛出 `WORKSPACE_UNAVAILABLE`；不伪造可用工作区。

**严格禁止的行为均未执行**：没有自动迁移、复制、删除、重置旧工作区或清空注册表；没有修改任何真实用户数据；所有旧数据场景仅使用合成夹具测试。历史真实用户数据损失仍为 **UNKNOWN**。

## 6. 核心存储失败边界（P0-03）

- 核心目录（`data/learner`、`data/sessions`）创建失败 → `ApplicationBootstrapError("storage_unavailable")` → HTTP 500 `{ "error": "storage_unavailable" }`（不是 200 空列表）；同一失败 1 秒内缓存，重复请求不重复初始化、不刷日志；冷却后新请求重试，修复底层问题后可恢复。
- `skills` 目录失败仅记录告警，不阻断核心数据。
- 配置加载失败、其他 bootstrap 异常 → `app_initialization_failed`（不暴露内部堆栈/路径）。
- 工作区失败与核心存储失败明确区分：工作区失败 → `workspaceState.available=false`，`GET /api/settings`、`/api/courses`、`/api/learner/profile`、`/api/learner/recommendations` 仍 200；依赖 Agent/工作区的路由（如 `GET /api/commands`、`/api/chat*`）返回 503 `{ "error": "workspace_unavailable" }`。
- 就绪判定保持 R2.1 严格性（身份 token + pid + settings/courses 形状）；核心数据不可用时 readiness 仍会失败，不会打开不可用的主界面。

## 7. 诊断日志（脱敏）

主进程：`[workspace] source=<类别> fallback=<true|false> reason=<拒绝原因> documents_error_code=<代码> error_code=<代码> stage=<阶段>`。
后端：`workspace ready` / `workspace unavailable…` / `workspace_initialization_failed`（`errorCode`、`workspaceCode`、`stage`、`workspaceSource`）/ `application bootstrap complete`（耗时、workspaceAvailable、workspaceSource）/ `application bootstrap failed`（`code`、`errorCode`）。

不记录用户名、完整绝对路径、课程/资料明文、配置内容、API Key 或身份/关闭凭据。
