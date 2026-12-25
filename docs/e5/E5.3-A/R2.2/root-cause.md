# E5.3-A-R2.2 根因分析（0.8.0-alpha.1 真实安装运行故障）

## 1. 用户报告的现象

安装并启动 0.8.0-alpha.1 后，以下页面同时不可用：

| 页面 | 现象 |
| --- | --- |
| 今日学习 | 「课程加载失败」「请求失败，请重试。」 |
| 下一步学习建议 | `Internal server error` |
| AI 学习 | 「课程列表读取失败：[object Object]」 |
| 我的学习档案 | 「请求失败，请重试。」`Internal server error` |

## 2. 独立复核已确认的诊断事实（只读筛选，不再重复读取）

- 错误类型：`Error: EPERM`；失败操作：`mkdir`；栈：`file-store.js:10:5` → `server.js:112:9` → `server.js:161:7` → `server.js:795:19`。
- 同一初始化错误出现 **53 次**。
- 失败 HTTP 请求：`GET /api/courses` 500 ×16、`GET /api/learner/profile` 500 ×10、`GET /api/learner/recommendations` 500 ×4、`GET /api/settings` 500 ×8。
- 失败位置对应 `ensureDir(paths.workspaceDir)`，目标为某磁盘根目录下的 `<Drive>:\My Learning Agent`。
- 用户实际运行的是 `.tmp_repro/install-test/My Learning Agent.exe`（2026-12-24 22:22 生成的旧候选），虽显示 0.8.0-alpha.1，但不包含 `electron/readiness.js` 与 `electron/shutdown-client.js`。

## 3. 已确认的根因（源码 + 受控复现）

1. **默认工作区父目录未校验**：`electron/main.js` 直接执行 `join(app.getPath("documents"), "My Learning Agent")`。`app.getPath("documents")` 返回字符串并不证明它适合作为应用工作区父目录——当 Windows 文档目录被重定向/配置为盘符根（如 `D:\`）时，目标变成 `D:\My Learning Agent`。旧代码没有拒绝盘符根、盘符相对、UNC/设备、普通文件、链接或受保护目录。
2. **创建失败直接击穿整个 bootstrap**：`apps/learning-agent/src/server.ts` 的 `ensureBootstrapped()` 在核心目录创建之后无条件 `ensureDir(paths.workspaceDir)`，并随后 `workspaceRegistry.ensureBootstrapped()`（内部再次 `ensureDir(workspaceDir)` 与 `.tmp`）。工作区创建抛出 EPERM → 整个 `bootstrapPromise` reject → 后续每个 `/api/*` 请求都重新进入初始化并再次失败（无失败缓存/冷却）→ settings、courses、learner profile、recommendations 全部 HTTP 500。
3. **错误文本直接暴露/对象化**：
   - `LearnerStartPanel`（`apps/learning-agent/web/src/react/pages/learn/LearnStartPanel.tsx`）把 `coursesError`（`CourseErrorRef` 对象）直接传给 i18n 插值 `{{message}}` → 显示 `[object Object]`。
   - `learner-store.ts` 的档案/建议错误直接返回 `err.message`（服务端 500 响应体为 `Internal server error`）→ 页面直接展示 `Internal server error`。
4. **为什么旧版仍能打开窗口**：旧候选没有 R2.1 的严格就绪判定（旧版只拦截 `/api/settings` 返回 503 的情况，返回 500 时仍可能继续打开主窗口）；因此窗口打开了，但所有业务接口 500。
5. **为什么此前自动化测试未发现**：既有测试都在「Documents 是合法可写临时目录」的前提下运行；Electron 侧测试只覆盖了 `documentsDir` 合法目录；后端测试直接传入可创建的 workspace 目录；没有覆盖 Documents 返回盘符根、mkdir EPERM/EACCES/EROFS、`.tmp` 创建失败、工作区初始化失败与核心存储失败的隔离。前端测试没有对 `LearnStartPanel` 的 `CourseErrorRef` 渲染结果与 500 文案做断言。
6. **新版如何防止相同问题**：
   - 新增单一工作区选择所有者 `electron/workspace-path.js`：拒绝不安全路径形态/位置；只在通过校验后探测写入；失败回退到 `<userData>/workspace`；记录选择避免来回跳转；显式自定义工作区不被静默覆盖。
   - 后端将工作区视为可降级能力：核心目录（learner/sessions）失败才报 `storage_unavailable`；工作区失败只标记 `workspace_available=false`，核心接口继续 200；失败缓存 1 秒冷却避免日志风暴；工作区相关路由返回 `workspace_unavailable`。
   - 前端复用 `useCourseErrorText` 渲染课程错误；learner-store 过滤内部错误文本并映射稳定错误码；新增非阻断工作区提示。

## 4. 仍未知的系统环境原因

以下均**未确认**，不得写成事实：

- 用户机器上 Windows「文档」目录为何返回盘符根（注册表 Known Folder 重定向、组策略、OneDrive/云盘接管、系统精简工具等）；
- `D:\My Learning Agent` mkdir EPERM 的具体来源（磁盘 ACL、只读介质、受控文件夹访问或其他安全策略）；
- 真实用户此前是否已有学习数据、是否受早期历史脚本影响：**UNKNOWN**（本轮未读取真实数据）。
