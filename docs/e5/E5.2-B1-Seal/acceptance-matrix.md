# G01–G25 封存核查矩阵

证据复用说明：A/V/Q/E 与 C01/C02/C04/C05 的独立验证来自上一轮 `docs/e5/E5.2-B1-Final-Review/`（候选 `c6cf744`，与 main tree 相同）；本轮新增非 stream N01–N05 与 C03 复核（`assets/non-stream/`、`assets/concurrency/`）。未直接复制研发报告的 PASS。

| Gate | 结果 | 生产代码位置 | 测试 / 实验 | 原始证据 | 实际断言 | 限制 |
|---|---|---|---|---|---|---|
| G01 Git 基准及冻结边界 | PASS | — | `git fetch/rev-parse/diff` | `assets/git/git-tree-verification.txt` | PR #32 合并；候选/merge/main tree 均 `53f723e`；diff exit 0；无后续提交 | 合并授权需用户确认 |
| G02 修复前问题复现或排除 | PASS | 父提交 | 独立 `review-baseline.mjs` | `docs/e5/E5.2-B1-Final-Review/assets/reproduction/baseline-results.json` | R01–R05 全部复现 | 研发 before-fix 日志版本不匹配（L13） |
| G03 首条引用不冒充创建证明 | PASS | `misconception-identity.ts` | A01/A03/A05/A10 | `.../f01-results.json` | 均 `provenance_unknown` | — |
| G04 新误区正式资格 | PASS | `auto-profile.ts` | A02、V0 | 同上 | A02 `trusted`；V0 出题成功 | — |
| G05 历史读取/人工管理 | PASS | `profile-updater.ts` | A07/A08 | 同上 | resolved；人工状态成功且不换资格 | — |
| G06 邀请绑定教学完成事实 | PASS | `chat.ts`、`record-store.ts` | N01、V0 | `assets/non-stream/n-results.json`、`.../http-results.json` | N01 200；offer M1 + `teaching_completed_at` | — |
| G07 未完成/失败无邀请 | PASS | `chat.ts` 完成判定 | N02/N03/N04、V2/V3 | 同上 | 500/普通教学均无邀请；无残留 claim | N03 依赖持久化抛错（L15） |
| G08 M1/M2 不可替换 | PASS | `sessions.ts` POST | V1、N05 | 同上 | 409 `teaching_offer_target_mismatch`；旧邀请 409 | — |
| G09 教学至练习权威交接 | PASS | `navigation.ts`、`sessions.ts` | 浏览器 S2；V0 | `docs/e5/E5.2-B1-Final-Review/assets/browser/` | 同一会话点击交接；冻结 M1 | 跨会话未支持（L12） |
| G10 跨课程/跨知识点保护 | PASS | `sessions.ts` | V5/V6/E03 | `.../http-results.json` | 跨课程 409；不存在会话 404 | 单学习者 |
| **G11 实时课程及会话写入资格复查** | **FAIL** | `sessions.ts` `revalidateRepairTarget` | **本轮 C03 复核** | `assets/concurrency/c03-recheck-full.json` | **旧请求 200、questions 1；对照新请求 409 `session_archived`、0** | **L14 阻塞** |
| G12 生成期间 offer 切换 | PASS | `sessions.ts`/`record-store.ts` | C01 | 同上 | 409 `repair_target_changed`，题目 0 | — |
| G13 同记录锁校验与提交 | PASS | `commitQuestion(expectedRepairOfferId)` | C01/C04 | 同上 | 锁内比较 pending/teaching offer | 归档标记在记录外（L14） |
| G14 重放兼容 | PASS | `question-service.ts` | C08/C09、V8 | 同上 | `created:false`、同题、题目 1 | — |
| G15 生成器收到目标 | PASS | `question-generator.ts` | Q1/Q2 | 同上 | 真实 Provider 请求含验证块 | — |
| G16 M1/M2 输入不同 | PASS | 同上 | Q1 vs Q2 | 同上 | `q1_differs_q2: true` | — |
| G17 模型不能替换目标 | PASS | `question-service.ts` | QModel | 同上 | 注入 422；文本提及不改冻结 M1 | — |
| G18 教学至作答完整链 | PASS | 全链路 | V0 | 同上 | 教学→邀请→冻结→作答 200 | — |
| G19 浏览器真实路径 | PASS | 前端/服务端 | S1–S5c | `.../browser-run.txt` | 8/8，pageerror 0，390px 无溢出 | 未覆盖 C03 |
| G20 普通学习无回归 | PASS | — | S4、定向、全量 | `.../full-suite-review.txt` | 普通教学/练习/历史题通过 | L08 抖动 |
| G21 未提前实现 B2/B3 | PASS | — | 代码搜索 | `assets/git/git-tree-verification.txt` + 源码 | 无诊断评分/修复证据/自动 resolved | — |
| G22 全量回归零失败 | PASS | — | `npx vitest run` | `.../full-suite-review.txt`、`answer-service-rerun-*.txt` | 研发 3020/0；独立 3019/1（answer-service 超时），单文件 34/34×2 | L08 |
| G23 前后端 TypeScript | PASS | — | `tsc --noEmit` | `.../typecheck/*.txt` | 均 exit 0 | — |
| G24 完整生产构建 | PASS | — | `npm run build` | `.../build-review.txt` | `✓ built`，exit 0 | — |
| G25 原始证据与限制登记 | PASS | — | 本目录 | `known-limitations.md` | 证据/限制完整 | — |

## 汇总

```text
PASS:  24
FAIL:  1（G11）
NOT_VERIFIED: 0
BLOCKED: 0
```

核心门禁 G11 失败，按任务书判定：

```text
E52_B1_SEAL_NOT_PASS
```
