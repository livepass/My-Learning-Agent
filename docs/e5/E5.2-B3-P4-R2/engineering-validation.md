# R2 工程验证记录

所有命令均在仓库根目录执行。记录真实结果，未执行的项明确标注。

## 1. 差异格式检查

```
git diff --check
```

结果：`DIFF_CHECK_OK`（仅 CRLF 提示，无空白错误）。

## 2. 前后端类型检查

```
npx tsc -p apps/learning-agent/tsconfig.json --noEmit --pretty false
npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit --pretty false
```

结果：两项均 **PASS**（无输出）。

## 3. 定向与相关回归测试

```
npx vitest run repair-continuation repair-cycle MisconceptionCard session-archive-store learner.misconception-closure learner.misconception-evidence navigation LearnPage.course-bar server.e52-b3p2-r1-review-verification server.e52-b3p4-user-loop
```

结果：**12 个文件 / 170 例全部通过**。

与本次修复直接对应的用例：

| 文件 | 例数 | 覆盖 |
| --- | --- | --- |
| `learning/repair-continuation.test.ts` | 9 | generate / resume_question / resume_attempt / finish_other_question / session_paused |
| `learning/repair-cycle.test.ts` | 5 | 修复周期身份与比较（无时钟） |
| `server/session-archive-store.test.ts` | 9（新增 4） | 归档三值状态 |
| `server/routes/learner.repair-continuation.test.ts` | 11（新增 2） | available / policy_off / 归档损坏 / 已归档 / 旧周期 / 历史邀请 / 两道已满 |
| `web/src/react/shell/navigation.test.ts` | 34（新增 3） | verification_resume 写入 / 刷新恢复 / 非法 session |
| `web/src/react/profile/MisconceptionCard.test.tsx` | 16（新增 2） | 缺失摘要与跨记录摘要都不显示入口 |

## 4. 全量测试

```
npx vitest run
```

结果：**274 个文件中 271 通过、3 失败**，集中在 Web 渲染类：

- `web/src/react/MarkdownArtifact.test.tsx`
- `web/src/react/EChartsPreview.test.tsx`（auto-preview while streaming）
- `web/src/react/MarkdownArtifact.mermaid-cold.test.tsx`

定性：三者与本次改动无文件交集，历史基线日志中同样通过。单独重跑：

```
npx vitest run MarkdownArtifact EChartsPreview
```

结果：**5 个文件 / 39 例全部通过**。判定为「满载并发下的资源竞争 / 超时」，非本次引入，记录在案而非忽略。

## 5. 生产构建

```
npm run build
```

结果：**PASS**，前端 `✓ built in 35.24s`。产物：

- `apps/learning-agent/dist/server.js`
- `apps/learning-agent/web/dist/index.html`

## 6. 提交

- 分支：`fix/e52-b3-p4-r2-second-verification`
- 提交信息：`fix(learning): complete repair continuation and guard stale verification writes`
- 提交 hash：以 `git log -1 --oneline` 为准（文档不记录易变值）。

## 7. 未执行

- 浏览器截图级验收（P05）
- 真实模型调用（P06，预算 0）
- Windows 桌面安装（E5.3-A）
