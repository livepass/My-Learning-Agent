# 工程验证

所有命令在仓库根目录执行（除另行注明）。

## 1. 定向测试

```
命令：npx vitest run <14 个文件>
结果：14 文件 / 278 用例 / 278 通过 / 0 失败
退出码：0
日志：assets/targeted-tests/targeted.txt、exit-code.txt
```

包含：`diagnostic-plan`、`diagnostic-derive`、`diagnostic-assessment`、
`diagnostic-persistence`（新增）、`server.e52-b2b1r1-http`（新增）、B1 四套件、
`question-service`、`scoring`、`answer-service`、`record-store`、前端
`PracticeDiagnosis.test.tsx`。

上一轮基准为 12 文件 / 233 例；本轮新增 2 个文件、45 例。

## 2. 全量测试

```
命令：npx vitest run --maxWorkers=2
结果：253 文件 / 3144 passed / 3 skipped / 0 failed (3147)
退出码：0
日志：assets/full-suite/full-suite-maxworkers2.txt、exit-code-maxworkers2.txt
```

与 B2-B1 基准（251 文件 / 3099 passed / 3 skipped）相比：+2 文件、+45 用例，
正好对应本轮新增的 `diagnostic-persistence.test.ts`（16 例）、
`server.e52-b2b1r1-http.test.ts`（2 例），以及既有文件新增的 27 例。

上一轮默认并发下出现时序抖动的两个文件（`answer-service.test.ts`、
`evidence-recovery.test.ts`）定向复核：2 文件 / 46 例 / 0 失败 / exit 0
（`assets/full-suite/flaky-isolated-rerun.txt`、`.exit.txt`）。本轮未改这两个文件的
断言或超时。

## 3. TypeScript

```
后端：npx tsc --noEmit -p tsconfig.json  → exit 0，stdout/stderr 为空
前端：npx tsc --noEmit -p tsconfig.json  → exit 0，stdout/stderr 为空
日志：assets/typecheck/{backend,web}.{stdout,stderr,exit}.txt
```

## 4. 生产构建

```
命令：npm run build
退出码：0
日志：assets/build/build.txt、exit-code.txt
```

## 5. 浏览器

```
命令：PLAYWRIGHT_MODULE=<temp>/playwright-core node docs/e5/E5.2-B2-B1-R1/assets/browser/run.mjs
结果：15 场景 / 15 通过 / 0 失败
截图：7 张（新增 07-partial-understanding.png）
日志：assets/browser/browser-summary.json、browser-run.txt
```

## 6. Git 检查

```
命令：git diff --check
退出码：0
禁止文件：repair-target.ts / misconception-identity.ts / evidence-adapter.ts / state-engine.ts 均未改动
```

## 7. 未执行的验证

- 真实模型实验（E0/E1/E2）。
- 学习者教学效果实验。
- 诊断置信度校准。
