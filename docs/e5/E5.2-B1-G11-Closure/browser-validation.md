# G11 浏览器回归验证（F03 / W01–W08）

分类：**ENGINEERING_FUNCTIONAL_VALIDATION**。

结论：**PASS**（8/8 场景通过，exit 0，无未捕获页面错误）。本验证使用**真实前端构建产物 + 真实后端进程 + 确定性 fixture 模型**，验证归档/提交边界在真实用户操作路径上的行为；**不代表真实模型的讲解质量或教学效果**，fixture 文本不构成教学有效性证据。

## 1. 运行环境与绑定

| 项 | 值 |
| --- | --- |
| 分支 | `fix/e52-b1-g11-session-archive-commit` |
| 候选提交（HEAD） | `8319c578edc98ff6bab763d4824b83322be8de50` |
| 候选 Git Tree | `a943fbd055c98619675fb1dbe88a97c78a79bf1c` |
| 浏览器 | 真实 Chrome `158.0.8127.108`（`C:/Program Files/Google/Chrome/Application/chrome.exe`，headless） |
| 驱动 | `playwright-core` 1.65.0（`$TEMP/mla-pw/node_modules/playwright-core`） |
| 前端 | `apps/learning-agent/web/dist`（本次运行前由 `npm run build` 重新生成，后端 `serveStatic` 提供） |
| 后端 | 真实 `apps/learning-agent/src/server.ts`（`--import tsx`，独立临时 `--home/--data-dir/--workspace/--skills-dir`） |
| 模型 | 确定性 fixture：SSE provider，按请求体是否含「出题助手」区分出题与聊天；不是真实模型 |
| 种子数据 | 通过真实 L1 profile store（`mutateProfile` / `recordEventAndUpdateProfile`）写入一个知识点与两条误区 D1/D2 |
| 运行时间 | 2026-12-06 15:03（本地） |
| 脚本 | `assets/browser/run.mjs` |
| 原始日志 | `assets/browser/browser-run.txt` |
| 结构化结果 | `assets/browser/browser-summary.json` |
| 截图 | `assets/browser/w01…w07*.png` |
| fixture 模型调用次数 | 5（3 次教学/普通聊天 + 2 次出题；另有后台自动标题调用不计入断言） |
| 页面错误 | 0（`pageErrors: []`） |

复现命令：

```powershell
$env:PLAYWRIGHT_MODULE="$env:TEMP/mla-pw/node_modules/playwright-core"
$env:B1G_BROWSER_OUTPUT="docs/e5/E5.2-B1-G11-Closure/assets/browser"
node docs/e5/E5.2-B1-G11-Closure/assets/browser/run.mjs
```

## 2. 场景与断言

### W01 针对性教学 → 权威邀请

入口：真实学习页 action 链接（`action=learn&action_misconception_id=M1`）。

| 断言 | 结果 |
| --- | --- |
| 卡片显示误区 D1 与「开始针对性学习」按钮 | ✅ |
| 点击后真实发送教学轮，fixture 回复落盘 | ✅ |
| 出现 `.mla-learn-verification`（`role="status"`），标题「针对性教学已开始」 | ✅ |
| 邀请文本含 D1，不含 D2 | ✅ |
| `GET /api/sessions/:id/learning/repair-target` 返回 `offer.misconception_id == M1` 且 `description == D1` | ✅ |
| 截图 `w01-teaching-invitation.png` | ✅ |

### W02 点击邀请 → 冻结正确误区并出题

| 断言 | 结果 |
| --- | --- |
| 点击「进行验证练习」进入练习页（URL `page=practice`） | ✅ |
| 页面显示确认卡「开始验证练习」且可点击 | ✅ |
| 点击后真实 `POST …/learning/questions/generate` 返回 200 | ✅ |
| `.mla-practice-verification` 显示 D1，不含 D2 | ✅ |
| DOM 不含内部 id（`misc_v2_…`）或 offer handle（`rto_…`） | ✅ |
| `#practice-answer-input` 可填写 | ✅ |
| 记录中恰好 1 题，且 `questions[0].repair_target.misconception_id == M1`（持久化判定，不依赖 UI） | ✅ |
| 截图 `w02-verification-question.png` | ✅ |

### W03 普通出题不受影响

| 断言 | 结果 |
| --- | --- |
| 新会话（真实 `learning/start` + `POST /learning` 初始化）在练习页可填写知识点并生成 | ✅ 200 |
| 显示 `.mla-practice-prompt`，**不**出现 `.mla-practice-verification` | ✅ |
| 记录中题目不带 `repair_target` | ✅ |
| 作答框可填写 | ✅ |
| 截图 `w03-ordinary-question.png` | ✅ |

### W04 归档有题目的会话 → 历史仍可读

入口：会话行菜单（`aria-label="会话操作：G11 误区教学会话"`）→「归档会话」。

| 断言 | 结果 |
| --- | --- |
| `POST /api/sessions/:id/archive` 返回 200 | ✅ |
| `GET /api/sessions` 中该会话 `archived=true`、`daily_visible=false` | ✅ |
| 归档中心（`?page=settings&tab=archive`）列出该会话（`.mla-archive-session`） | ✅ |
| 点击「查看历史」回到学习页，历史消息（fixture 教学回复）可读 | ✅ |
| 显示只读提示「该会话已归档，本次会话仅供查看…」 | ✅ |
| 不再显示验证邀请按钮 | ✅ |
| 截图 `w04-archived-history.png` | ✅ |

### W05 已归档会话再次出题被拒

| 断言 | 结果 |
| --- | --- |
| 已归档会话在练习页仍可点「生成练习题」（按钮未因归档被禁用，拒绝来自服务端） | ✅ |
| 真实生成请求返回 409，`error == "session_archived"` | ✅ |
| 页面显示归档拒绝文案（服务端 message 原样渲染） | ✅ |
| 学习记录文件**字节完全一致**（`before === after`） | ✅ |
| 记录中题目数仍为 0 | ✅ |
| `archives.json[session] === true` | ✅ |
| 截图 `w05-archived-refusal.png` | ✅ |

### W06 恢复 → 合法学习继续

| 断言 | 结果 |
| --- | --- |
| 归档中心「恢复会话」触发 `POST …/unarchive`，200 | ✅ |
| 出现「已恢复到日常学习」反馈 | ✅ |
| `GET /api/sessions` 中 `archived=false`、`daily_visible=true` | ✅ |
| 恢复后在练习页生成题目 200，记录恰好 1 题 | ✅ |
| 截图 `w06-restored-generation.png` | ✅ |

### W07 刷新/重开保持历史与恢复状态

| 断言 | 结果 |
| --- | --- |
| 直接打开已归档会话 URL：只读提示 + 历史消息仍可见 | ✅ |
| 刷新后同样可见（不依赖内存状态） | ✅ |
| 恢复后的会话：打开不显示归档提示，刷新后仍不显示 | ✅ |
| 重开练习页仍显示已持久化的题目，且普通题不渲染验证块 | ✅ |
| 截图 `w07-refresh.png` | ✅ |

### W08 无未捕获页面错误

| 断言 | 结果 |
| --- | --- |
| 整个运行期间 `pageerror` 数量为 0 | ✅ |

## 3. 脚本迭代记录（如实说明）

最终运行前，脚本自身有三次假设错误，均修正于脚本（不涉及生产代码）：

1. 归档入口假设为欢迎页历史列表；实际会话行菜单只在会话打开时的侧栏渲染 → 改为先打开该会话 URL 再操作行菜单。
2. W05 断言的服务端文案取自提交内部错误；实际归档会话在**请求前置守卫**即被拒绝，文案为「该会话已归档，仅供查看；请在「系统设置 → 归档会话」恢复会话后再继续学习。」→ 断言改为按 `error == session_archived` + 归档文案前缀判定（两处拒绝同码同语义）。
3. W07 假设刷新练习页 URL 能恢复会话；实际练习页只在 review intent 下从 URL 恢复会话（设计如此）→ 改为在学习页 URL 上验证刷新，再按真实用户路径重新进入练习页。

前两次失败运行的日志未单独留存；本目录保留的是最终 8/8 通过运行的原样日志。

## 4. 证据边界

- 本验证证明的是：归档标志与提交边界在真实前后端上对用户可见行为正确（邀请、冻结、普通出题、归档只读、409 拒绝且零写入、恢复后可写、刷新持久）。
- 不证明：真实模型的讲解质量、误区识别的教学有效性、跨进程并发（见 `known-limitations.md` L01）。
- W02/W05 的「零写入」以学习记录文件字节与题目数判定，不以 UI 文案为准。
