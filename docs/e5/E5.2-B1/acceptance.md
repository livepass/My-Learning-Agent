# E5.2-B1：验收门禁

| 门禁 | 结论 | 依据 |
| --- | --- | --- |
| G01 Git 基准正确，main 未修改 | PASS | §1 |
| G02 现有业务链路已实际审查 | PASS | `baseline-audit.md` |
| G03 B1 来源安全前置门禁 | PASS | `source-authority-validation.md`、`assets/source-authority/targets.txt` |
| G04 统一权威解析入口复用 | PASS | §4 |
| G05 合法误区可建立正式教学目标 | PASS | `B101`、`E01` |
| G06 不可信目标不能获得正式资格 | PASS | `B102–B109`、`S02–S07` |
| G07 教学目标与 VerificationOffer 一致 | PASS | `verification-offer-integration.md`、`E01/V02` |
| G08 验证请求不能替换权威目标 | PASS | `Q04/V03/V05` |
| G09 出题前目标资格重新验证 | PASS | `E05/Q05` |
| G10 异步生成期间失效保护 | PASS | `Q06`（provider 屏障） |
| G11 正式题目持久化冻结目标 | PASS | `E01/Q01/V02`、`Q12/A06` |
| G12 题目版本与目标绑定一致 | PASS | `Q11`、`Q12`、`A05` |
| G13 作答请求不能替换目标 | PASS | `A01–A05/A08` |
| G14 跨课程及跨知识点隔离 | PASS | `E03/Q07`、`Q04` 的 otherConcept |
| G15 历史及普通知识点练习兼容 | PASS | `Q08/A07`、全量回归 |
| G16 重启及会话恢复后目标完整 | PASS | `Q12/A06`、浏览器 `B1-V03` |
| G17 B2/B3 可直接读取冻结目标 | PASS | `Q12/A06`、`question.repair_target` |
| G18 未提前生成正式误区关联证据 | PASS | `A01–A05/A08`（`evidence_ids` 不变） |
| G19 真实生产端到端路径 | PASS | `assets/http-tests/b1-http.txt`（10 例） |
| G20 前端必要交互验收 | PASS | `assets/browser/browser-run.txt`（7 场景 0 失败） |
| G21 全量回归及工程检查 | PASS | §5 |
| G22 冻结范围及已知限制完整登记 | PASS | `final-audit.md` §3/§4 |

## 1. Git 基准

```
父提交：6ee663d1cff054e5832a80a8b4c111324f431a8f（tree 0c900f53d3cb5f3dbb5a43a8361798e626cdfaab，PR #31）
开发分支：feat/e52-b1-trusted-misconception-target
main：未修改、未合并
```

## 2. 专项测试

| 组 | 文件 | 用例 | 日志 |
| --- | --- | --- | --- |
| 来源安全 + 教学目标 | `e52-b1-targets.test.ts` | 17 | `assets/source-authority/targets.txt` |
| 真实 HTTP 端到端 | `server.e52-b1-verification.test.ts` | 10 | `assets/http-tests/b1-http.txt` |

## 3. 定向回归

24 个文件 / 402 用例通过，退出码 0：`assets/targeted-tests/targeted-regression.txt`
（B0 可信目标、身份歧义、真实 Agent 工具、教学入口、出题/作答、E5.1 证据链、E5.2-A 状态诊断、课程生命周期）。

## 4. G04 复用证据

`learning/repair-target.ts` 只调用 `resolveTrustedMisconceptionTarget`；`learning/action-context.ts`
与 `server/routes/sessions.ts` 都走 `resolveRepairTarget` / `revalidateRepairTarget`，
没有第二套身份、歧义、课程或来源校验。

## 5. 工程检查

| 项 | 命令 | 退出码 | 日志 |
| --- | --- | --- | --- |
| 全量测试 | `npx vitest run` | 0 | `assets/full-suite/full-suite.txt` |
| 后端 TS | `npx tsc -p apps/learning-agent/tsconfig.json --noEmit` | 0 | `assets/typecheck/backend.txt` |
| 前端 TS | `npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit` | 0 | `assets/typecheck/frontend.txt` |
| 生产构建 | `npm run build` | 0 | `assets/build/build.txt` |

全量结果：**241 文件 / 2995 用例 / 2992 通过 / 0 失败 / 3 跳过**（新增 27 例）。
本轮未出现失败，无需 flaky 归因。

## 6. 浏览器

`assets/browser/browser-run.txt`、`browser-summary.json`，截图
`practice-verification.png` / `practice-answer.png` / `practice-ordinary.png` / `practice-verification-390.png`。
Provider 为确定性 fixture：结论是工程功能验证，不代表真实模型教学效果。
