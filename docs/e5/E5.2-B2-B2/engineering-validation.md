# 工程验证

所有命令在仓库根目录执行（除另行注明）。

## 1. 定向测试

```
命令：npx vitest run <17 个文件>
结果：17 文件 / 317 用例 / 317 通过 / 0 失败
退出码：0
日志：assets/targeted-tests/targeted.txt、exit-code.txt
```

17 个文件（含本轮新增 3 个）：

| 文件 | 用例 |
|---|---|
| `record-store.test.ts` | 59 |
| `question-service.test.ts` | 41 |
| `answer-service.test.ts` | 34 |
| `diagnostic-derive.test.ts` | 51（+6） |
| `diagnostic-recovery.test.ts`（新增） | 16 |
| `diagnostic-snapshot.test.ts`（新增） | 11 |
| `diagnostic-assessment.test.ts` | 19 |
| `diagnostic-persistence.test.ts` | 16 |
| `diagnostic-plan.test.ts` | 16 |
| `scoring.test.ts` | 10 |
| `server.e52-b2b1r1-http.test.ts` | 2 |
| `server.e52-b2b2-e2e.test.ts`（新增） | 6 |
| `server.g11-commit-boundary.test.ts` | 4 |
| `e52-b1f-repro.test.ts` | 5 |
| `server.e52-b1-verification.test.ts` | 10 |
| `e52-b1f-specialized.test.ts` | 9 |
| `PracticeDiagnosis.test.tsx` | 8 |

上一轮基准 14 文件 / 278 例；本轮 **+3 文件、+39 例**（快照 11、恢复 16、e2e 6、
`diagnostic-derive` +6）。

## 2. 全量测试

```
命令：npx vitest run --maxWorkers=2
结果：256 文件 / 3183 passed / 3 skipped (3186) / 0 failed
退出码：0
耗时：464.17s
日志：assets/full-suite/full-suite-maxworkers2.txt、exit-code-maxworkers2.txt
```

与上一轮基准（253 文件 / 3144 passed / 3 skipped）相比：**+3 文件、+39 例**，
与定向新增完全对应。跳过数仍为 3，本轮未新增跳过用例。

上一轮出现过并发时序抖动的两个文件定向复核：

```
命令：npx vitest run apps/learning-agent/src/learning/answer-service.test.ts \
                       apps/learning-agent/src/learning/evidence-recovery.test.ts
结果：2 文件 / 46 用例 / 0 失败
退出码：0
日志：assets/full-suite/flaky-isolated-rerun.txt、flaky-isolated-rerun.exit.txt
```

本轮未修改这两个文件的断言或超时。

## 3. TypeScript

```
后端：npx tsc --noEmit -p tsconfig.json  → exit 0
前端：npx tsc --noEmit -p tsconfig.json  → exit 0
日志：assets/typecheck/{backend,web}.{stdout,stderr,exit}.txt
```

stdout/stderr 均为空。

## 4. 生产构建

```
命令：npm run build
退出码：0
日志：assets/build/build.txt、exit-code.txt
```

## 5. 浏览器

```
命令：PLAYWRIGHT_MODULE=<temp>/playwright-core node docs/e5/E5.2-B2-B2/assets/browser/run.mjs
结果：18 场景 / 18 通过 / 0 失败 / exit 0
截图：7 张（含 07-partial-understanding.png）
日志：assets/browser/browser-summary.json、browser-run.txt
```

## 6. Git 检查

```
git diff --check  → 退出码 0
禁止文件（repair-target.ts / misconception-identity.ts / evidence-adapter.ts /
state-engine.ts）未改动
B1 四套件文件未改动
```

## 7. 未执行的验证

- 真实模型实验（E0/E1/E2）。
- 学习者教学效果实验。
- 诊断置信度校准。
- 提示曝光来源。
