# G01–G25 独立验收矩阵

候选 `c6cf744` / tree `53f723e`。结果状态仅使用 PASS / FAIL / NOT_VERIFIED / BLOCKED。

| Gate | 结果 | 生产代码位置 | 测试 / 实验 | 原始证据 | 独立说明 | 剩余限制 |
|---|---|---|---|---|---|---|
| G01 Git 基准及冻结边界 | PASS | — | `git fetch` / `rev-parse` / `diff --name-status` | `assets/git/remote-state.txt` | 候选与父提交、tree 均绑定；main 已由 PR #32 合并，见 `git-baseline-audit.md` | main 合并授权需用户确认 |
| G02 修复前问题复现或排除 | PASS | 父提交 `465637e` | 独立 `review-baseline.mjs` | `assets/reproduction/baseline-results.json` | R01–R05 五项均复现；研发 before-fix 日志版本不匹配，已用独立复现代替 | L13 证据链 |
| G03 历史首条引用不能冒充创建证明 | PASS | `misconception-identity.ts` | A01/A03/A05/A10 | `assets/reproduction/f01-results.json` | A01/A03/A05/A10 均 `provenance_unknown` | — |
| G04 合法新误区仍具有正式资格 | PASS | `auto-profile.ts` / `misconception-identity.ts` | A02、V0 | 同上 + `http-results.json` | A02 `trusted`；V0 正式出题 | — |
| G05 历史读取及人工管理兼容 | PASS | `resolveMisconceptionById`、`profile-updater.ts` | A07/A08 | 同上 | 读取 resolved；人工状态/策略成功且不换取资格 | — |
| G06 正式邀请绑定实际教学完成事实 | PASS | `chat.ts` / `record-store.ts` | V0 | `http-results.json` | 邀请含 `teaching_completed_at`，target=M1 | — |
| G07 未完成/失败教学不产生邀请 | PASS | `chat.ts` 完成判定 | V2/V3、浏览器 S1b | 同上 + `assets/browser/browser-run.txt` | 无邀请、无残留 claim | V9 未单独构造 abort |
| G08 同知识点 M1/M2 不可错误替换 | PASS | `sessions.ts` POST 校验 | V1、V9（研发） | `http-results.json` | 409 `teaching_offer_target_mismatch`；新教学生成新邀请 | — |
| G09 教学会话至练习会话权威交接 | PASS | `navigation.ts`、`sessions.ts`、`PracticePage.tsx` | 浏览器 S2；V0 | 浏览器 8/8、`http-results.json` | 同一会话页面交接真实点击通过 | L12 跨会话转移未支持 |
| G10 跨课程及跨知识点目标保护 | PASS | `sessions.ts` gate/校对 | V5、V6、E03 | `http-results.json` | 跨课程 409；不存在会话 404 | 单学习者系统，V6 以不存在会话验证 |
| G11 实时课程及会话写入资格复查 | **FAIL** | `sessions.ts` `revalidateRepairTarget` | C03（独立） | `http-results.json` C03 | 课程归档拒绝；**会话归档旧请求 200、写 1 题**；同状态新请求 409 `session_archived` | 核心缺陷，见 L14 |
| G12 生成期间 offer 切换保护 | PASS | `sessions.ts` + `record-store.ts` | C01 | `http-results.json` | 409 `repair_target_changed`，题目 0；M2 后续正常 | — |
| G13 同一记录锁内校验与提交 | PASS | `commitQuestion(expectedRepairOfferId)` | C01/C04 屏障 | 同上 | 记录锁内比较 pending/teaching offer | 归档标记在记录外（L14） |
| G14 合法历史题目及请求重放兼容 | PASS | `question-service.ts` replay | C08/C09、V8 | 同上 | `created: false`、同题、题目 1 | — |
| G15 实际生成器收到具体误区条件 | PASS | `question-generator.ts` | Q1/Q2 | `http-results.json` Q | 真实 Provider 请求含 `## 本次针对性验证` | — |
| G16 M1/M2 Provider 输入不同 | PASS | 同上 | Q1 vs Q2 | 同上 | `q1_differs_q2: true`，互不含对方描述 | — |
| G17 模型不能替换服务端冻结目标 | PASS | `question-service.ts` / `record-store.ts` | QModel | 同上 | 顶层注入 422；文本提及不改冻结 M1 | — |
| G18 真实教学至正式作答完整链路 | PASS | 全链路 | V0/E01 | 同上 | 教学 200→邀请→出题→冻结 M1→作答 200 | — |
| G19 浏览器实际教学至练习路径 | PASS | 前端 + 服务端 | S1–S5c | `assets/browser/browser-run.txt` | 8/8，pageerror 0，390px 无溢出 | 未覆盖 C03 |
| G20 普通学习及历史题目无回归 | PASS | — | S4、定向 851、全量 | `assets/tests/full-suite-review.txt` | 普通教学/练习/历史题通过 | 独立全量 1 例既有超时（L08） |
| G21 未提前实现 B2/B3 | PASS | — | 代码搜索 | `assets/git/remote-state.txt` + 源码 | 无新增诊断评分/修复证据/自动 resolved | — |
| G22 全量回归零失败 | PASS | — | `npx vitest run` | `assets/tests/full-suite-review.txt`、`answer-service-rerun-*.txt` | 研发 244/3020/0；独立 244/3019/1（answer-service 超时），单文件两次 34/34 | L08 既有抖动 |
| G23 前后端 TypeScript | PASS | — | `tsc --noEmit` | `assets/typecheck/*.txt` | 前后端 exit 0 | — |
| G24 完整生产构建 | PASS | — | `npm run build` | `assets/build/build-review.txt` | `✓ built`，exit 0 | — |
| G25 原始证据及已知限制登记 | PASS | — | 本目录 | `known-limitations.md` | 证据与限制均已登记 | — |

## 汇总

```text
PASS:  24
FAIL:  1（G11）
NOT_VERIFIED: 0
BLOCKED: 0
```

核心门禁 G11 失败，按任务书情况 B 判定：

```text
E52_B1_FINAL_CORE_NOT_PASS
NOT_READY_FOR_MERGE
```
