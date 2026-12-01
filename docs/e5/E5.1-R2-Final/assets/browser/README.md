# E5.1-R2-Final 严格浏览器验收脚本

在 R2 脚本基础上重写断言层：**每个 PASS 前必须有页面状态、HTTP 状态或持久化记录断言**；任一强制场景失败会把该场景记为 FAIL，并让进程以非零码退出。

## 1. 环境

| 项目 | 值 |
|---|---|
| 浏览器 | Google Chrome for Testing 159.0.8154.6（`chromium-1255/chrome-win64/chrome.exe`） |
| 驱动 | `playwright-core@^1.65.1`（临时目录，不提交） |
| 服务端口 | 18971（`R2_PORT`） |
| Provider 端口 | 18972（`R2_PROVIDER_PORT`） |

```bash
mkdir -p /tmp/e51-browser-r2f && cd /tmp/e51-browser-r2f
npm init -y >/dev/null && npm install playwright-core@1.65.1
cp <repo>/docs/e5/E5.1-R2-Final/assets/browser/run.mjs .
cd <repo> && npm run build
node /tmp/e51-browser-r2f/run.mjs
```

`R2_CHROME` 指定浏览器；`R2_ROOT` 指定仓库；`KEEP_HOME=1` 保留临时 HOME。

## 2. 严格断言

- `node:assert/strict`；`step(id, fn)` 捕获失败并记录 `FAIL <id>`；
- 生成/提交通过 `page.waitForResponse` 校验真实 HTTP 状态与响应体；
- 证据归属通过 `/api/learner/profile`、`/api/sessions/:id/course-context` 与隔离 `learner/events.jsonl` 校验；
- 任一 `FAIL` → `process.exitCode = 1`；
- 失败时自动截图 `FAIL-<id>.png`。

## 3. 负向检查

```bash
R2_NEGATIVE_AT=BR204 node run.mjs
```

脚本会在 BR204 把期望知识点 ID 替换为 `concept_wrong`，断言必须失败、BR204 记为 FAIL、退出码为 1。用于证明「断言失败不会被吞掉」。

## 4. 证据导出

运行结束写 `evidence.json`（脱敏）：

- `profiles.S0/S1/S2`：BR212 教学前/教学后/证据后；
- `questions`：每次生成响应的 `question_id/concept_id/kind/review`；
- `finalizes`：`profile_version/attempt.stage/replayed`；
- `evidence_events`：隔离事件日志中的正式证据片段；
- `recommendations.S0/S2`：教学前/后的服务端建议；
- `courses/session ids`、`mobile` 溢出值、`br211b` 前后 URL。

不包含密钥、用户名或完整临时目录。

## 5. 场景

BR205、BR212（S0/S1/S2）、BR211-A、BR208、BR209、BR211-B、BR210、BR201–BR204、B09、B10、B14、B15、B22、B23、B18、BR206/BR207（应用内切换）、MF01–MF08@390/320、B24。

## 6. 清理

结束 `browser.close()`、`child.kill()`、`provider.close()`，删除临时 HOME；证据已先写入仓库目录。
