# E5.2-B2-B1 验收记录

所有日志为原始输出，保存在 `assets/` 下，未被 `.gitignore` 忽略。
命令均在仓库根目录执行（除非另行注明）。

## 1. 定向测试

```
命令：npx vitest run <12 个文件>
文件：diagnostic-plan.test.ts, diagnostic-derive.test.ts, diagnostic-assessment.test.ts,
      server.e52-b1-verification.test.ts, e52-b1f-specialized.test.ts, e52-b1f-repro.test.ts,
      server.g11-commit-boundary.test.ts, question-service.test.ts, scoring.test.ts,
      answer-service.test.ts, record-store.test.ts,
      web/.../practice/PracticeDiagnosis.test.tsx
结果：12 文件 / 233 用例 / 233 通过 / 0 失败 / 0 跳过
退出码：0
日志：assets/targeted-tests/targeted.txt、exit-code.txt
```

（后端子域 11 文件 / 225 例；加上前端 `PracticeDiagnosis.test.tsx` 8 例为 233 例。）

新增测试：

| 文件 | 用例数 |
|---|---|
| `learning/diagnostic-plan.test.ts` | 16 |
| `learning/diagnostic-derive.test.ts` | 22 |
| `learning/diagnostic-assessment.test.ts` | 15 |
| `web/.../practice/PracticeDiagnosis.test.tsx` | 8 |
| 合计新增 | **61** |

B1 四个既有套件只改 fixture 回复（验证题补提案），断言未变。

## 2. 全量测试

```
命令：npx vitest run
基线（任务书）：247 文件 / 3038 passed / 3 skipped / 0 failed
本轮：见下方「全量结果」小节与 assets/full-suite/
```

### 全量结果

本机为 Windows 11 / 8 核 / 16 GB。默认并发（`npx vitest run`，workers 取 CPU 核数）
下全量跑过两次，都出现与本轮改动无关的时序抖动；把并发压到 2 后全量一次通过。
原始输出保留，不隐藏失败。

| 轮次 | 开始 | 命令 | 文件 | 用例 | 退出码 | 日志 |
|---|---|---|---|---|---|---|
| 0 | 17:33 | `npx vitest run` | 249 | 3074 passed / 2 failed / 3 skipped (3079) | 1 | 未留存（后台任务输出仅保留尾部） |
| 1 | 19:00 | `npx vitest run` | 250 | 3086 passed / 5 failed / 3 skipped (3094) | 1 | `assets/full-suite/full-suite.txt` |
| 2 | 19:20 | `npx vitest run --maxWorkers=2` | **251** | **3099 passed / 0 failed / 3 skipped (3102)** | **0** | `assets/full-suite/full-suite-maxworkers2.txt` |

- 轮次 0（较早的一次快照，测试文件当时尚未写全）2 个失败都在
  `learning/evidence-recovery.test.ts` 的并发用例，`Test timed out in 5000ms`。
- 轮次 1 的 5 个失败全部落在 `learning/answer-service.test.ts`：
  `学习记录写入失败`、两个 5 s 超时、`expected 404 to be 409`、`expected false to be true`。
- 两个套件单独重跑：`evidence-recovery.test.ts` 12/12 + `answer-service.test.ts` 34/34
  = 46/46，exit 0（`assets/full-suite/flaky-isolated-rerun.txt`、`.exit.txt`）；
  压到 `--maxWorkers=2` 后全量重跑两者也都通过。

因此判定为高并发下的时序抖动（这些套件自带 5 s 超时断言与文件锁竞争，8 核机器上
满并发时排队超时），**不是本轮代码回归**：失败点都在不涉及诊断的既有用例上，
本轮对 `answer-service.ts` 的改动只是诊断字段的写入与投影。

轮次 2 是最终记录的全量结果：**251 文件 / 3099 passed / 3 skipped / 0 failed / exit 0**，
包含本轮新增的 `PracticeDiagnosis.test.tsx` 8 例（轮次 0/1 的收集发生在部分新增测试
文件写入前后，所以文件数不同）。

## 3. TypeScript

后端（`apps/learning-agent`）：

```
命令：npx tsc --noEmit -p tsconfig.json
stdout：（空）
stderr：（空）
退出码：0
日志：assets/typecheck/backend.{stdout,stderr}.txt、backend.exit.txt
```

前端（`apps/learning-agent/web`）：

```
命令：npx tsc --noEmit -p tsconfig.json
stdout：（空）
stderr：（空）
退出码：0
日志：assets/typecheck/web.{stdout,stderr}.txt、web.exit.txt
```

## 4. 生产构建

```
命令：npm run build
退出码：0
日志：assets/build/build.txt、assets/build/exit-code.txt
```

## 5. Git 检查

```
命令：git diff --check deab34e..HEAD
退出码：0（无空白错误）

提交（deab34e 之上 5 个）：
  1a47c69 feat(learning): implement misconception diagnostic contracts
  b288d31 feat(learning): freeze diagnostic plans with verification questions
  d1dcb1c feat(learning): derive dual-track assessment from frozen evidence
  d39f0a2 feat(learning): expose attempt-level misconception diagnostic feedback
  HEAD    docs(learning): record E52-B2-B1 implementation evidence and acceptance

工作区：git status --short 为空
禁止文件 diff：repair-target.ts / misconception-identity.ts /
                evidence-adapter.ts / state-engine.ts 均为空
日志：assets/git/refs.txt、assets/git/final-commits.txt、assets/git/diff.txt
```

## 6. 浏览器验证

```
命令：PLAYWRIGHT_MODULE=<local>/playwright-core node docs/e5/E5.2-B2-B1/assets/browser/run.mjs
结果：14 场景 / 14 通过 / 0 失败
截图：6 张
日志：assets/browser/browser-summary.json、browser-run.txt
```

## 7. 确定性实验

```
命令：node_modules/.bin/tsx scripts/e52-b2b1-diagnostic-experiments.mts
结果：A 15/15、B 10/10、C 12/12、D 全部断言成立、E 12 例、恢复 9 例、历史 5 例、T12 4 例、并发 1 例
Provider 调用：61 次（含失败/重试场景）
产物：assets/（152 个文件，逐目录计数见 experiment-results.md 第 9 节）
```

## 8. 未执行的验证

- 真实模型实验（E0/E1/E2）。
- 学习者教学效果实验。
- 诊断置信度校准。
