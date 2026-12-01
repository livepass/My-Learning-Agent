# E5.1-R2 浏览器验收脚本

真实 Chromium + 真实前端构建产物 + 真实服务端 + 独立隔离存储 + 确定性模拟 Provider。
不使用真实大模型，不读取或修改用户真实学习数据与模型配置。

## 1. 环境

| 项目 | 值 |
|---|---|
| 浏览器 | Google Chrome for Testing 159.0.8154.6（`%LOCALAPPDATA%/ms-playwright/chromium-1255/chrome-win64/chrome.exe`） |
| 驱动 | `playwright-core@^1.65.1` |
| Node | 与仓库一致（`node --import tsx` 启动服务端） |
| 服务端口 | 18961（可用 `R2_PORT` 覆盖） |
| Provider 端口 | 18962（可用 `R2_PROVIDER_PORT` 覆盖） |

脚本不提交 `node_modules`。在一个临时目录安装驱动，再把脚本复制过去执行：

```bash
mkdir -p /tmp/e51-browser-r2 && cd /tmp/e51-browser-r2
npm init -y >/dev/null
npm install playwright-core@1.65.1
cp <repo>/docs/e5/E5.1-R2/assets/browser/run.mjs .
```

如 Chromium 不在默认路径，用 `R2_CHROME=/absolute/path/to/chrome.exe` 指定。

## 2. 构建与运行

```bash
cd <repo>
npm run build
node /tmp/e51-browser-r2/run.mjs
```

可选环境变量：

| 变量 | 作用 |
|---|---|
| `R2_ROOT` | 仓库根目录（默认 `D:/wo/code/My-Learning-Agent`） |
| `R2_CHROME` | Chromium 可执行文件 |
| `R2_PORT` / `R2_PROVIDER_PORT` | 端口 |
| `KEEP_HOME=1` | 保留临时 HOME（默认运行后删除） |

## 3. 隔离与数据准备

- `mkdtemp()` 创建独立 HOME，服务端以 `--home / --config-dir / --data-dir / --workspace / --skills-dir` 全部指向该目录；
- 独立 `config/config.json` 只定义 `fixture` Provider，不读取用户配置；
- 通过真实 `POST /api/courses` 创建「英语同义替换」「高等数学」两门课程；
- `seed()` 只写临时目录内的 `learner/profile.json` 作为初始学习状态；被验收流程全部通过真实页面点击、真实 API、真实评分与证据写入完成；
- 运行结束删除临时 HOME（`KEEP_HOME=1` 可保留）；
- 脚本不含任何 API 密钥或私人数据。

## 4. 模拟 Provider 行为

同一个本地 HTTP 服务按请求体分流：

| 请求体特征 | 返回 |
|---|---|
| 含 `judgment` | 评分结果：`result=partial`，带 criteria |
| 含 `reference_answer` | 题目：按提示词「题目类型必须是 X」返回 `application` / `transfer` / `free_recall` |
| 其他 | 针对性教学文本 |

可控注入（脚本内部状态，不改变生产逻辑）：

| 控制 | 作用 |
|---|---|
| `pauseTeaching()` / `releaseTeaching()` | 教学请求在 Provider 内暂停，用于 BR206/BR207 的确定性并发 |
| `failTeaching` | 教学请求返回 500，用于 BR208 |
| `failQuestions` | 出题请求返回 500，用于 B22 失败与恢复 |
| `page.route("**/learning/attempts/*/finalize")` | 正式证据提交返回 500，用于 B23；解除后重试 |

## 5. 场景

P0：BR201 跨课程复习不匹配、BR202 点击目标课程新建会话、BR203 生成复习题、BR204 评分/正式证据、BR205 教学成功与验证入口、BR206 教学切会话、BR207 教学离开页面、BR208 教学失败、BR209 失败后重试、BR211 失败后刷新、BR212 验证练习完整闭环。

R1 遗留补充：B09 诊断生成题目、B10 迁移生成题目、B14 取消行动、B15 双击、B18 前进/后退/刷新、B19/B20 移动端、B21 语言、B22 模型失败恢复、B23 证据失败与重试、B24 档案/课程页。

BR210（用户主动停止）未在浏览器中单独执行：停止按钮的终态由 `chat-store.test.ts` 与 `LearnPage.action-intent.test.tsx` 的 `aborted` 用例覆盖，未冒充浏览器通过。

## 6. 证据

- `*.png`：每个场景的页面截图；
- `browser-summary.json`：运行时间、浏览器版本、Provider 调用数、双课程 ID、逐场景 PASS/FAIL；
- 运行日志由执行者重定向保存（仓库内 `browser-run.txt` 为一次实际运行记录）。

## 7. 清理

脚本结束会 `browser.close()`、`child.kill()`、`provider.close()` 并删除临时 HOME。若中断，可手动删除 `/tmp/e51-r2-browser-*` 与 `/tmp/e51-browser-r2`。
