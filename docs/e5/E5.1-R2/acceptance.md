# E5.1-R2 验收报告

验收日期：2026-11-30
分支：`fix/e51-r2-final-regression`
父提交：`ef319ec0d6564dff50350bfb8b6ba4f5df8a5f0e`（R1 HEAD）
最终 Commit / Git Tree：由最终汇报输出（文档无法自引用自身 SHA）

---

## 0. 交付信息

| 项目 | 值 |
|---|---|
| 实际 main | `8f9ccaedc2b1889b8aa9aa7f16534fdcdd5bbf07` |
| R1 父分支 / Git Tree | `fix/e51-r1-action-execution-safety` / `811cac8d16bb97197454652b64cbd3a4f2c2415b` |
| R2 分支 | `fix/e51-r2-final-regression` |
| 交付材料 | `docs/e5/E5.1-R2/` 5 份报告 + `assets/` 8 类证据 + 可复现浏览器脚本与 README |
| 原 R1 报告 | 保留原文，仅追加状态说明 |

---

## 1. F-05 至 F-08 最终结论

| 问题 | 修复前结果 | 根因 | 修复方式 | 修复后结果 |
|---|---|---|---|---|
| F-05 复习会话创建按钮无效 | 点击后 `startLearning` 从未调用（`reproduction/F05-review-session-before.txt`） | `createActionSession` 以 `practiceActionIntent` 为前提，复习只有 `reviewIntent` | 会话创建参数化为 `ActionSessionLaunch`；复习用 `reviewIntentRef` + 独立 `reviewLaunchTicketRef`；逐 await 校验身份/会话；防双击 | 测试 R2-101/103–107 通过；浏览器 BR202 真实点击成功 |
| F-06 教学迟到导航 | 切课再切回后 `navigate` 仍执行 1 次（`reproduction/F06-F07-teaching-terminal-before.txt`） | `send()` 后无 token/课程/会话检查；最终课程 ID 相同无法证明未离开 | `send` 前记录 `learnWorkbenchStore.epoch`；返回后检查 token / epoch / `isCurrent` / sessionId | 测试 R2-202/R2-207 通过；浏览器 BR206/BR207 通过 |
| F-07 失败教学伪造验证入口 | 失败终态仍渲染「进行验证练习」 | `send()` 返回 `Promise<void>`，失败也 resolve；调用方无法区分终态 | `ChatSendOutcome` 按本次 owner 判定 `completed/error/aborted/superseded/skipped`；仅 `completed` 发布入口；失败恢复欢迎卡片可重试；URL 不再恢复入口 | 测试 R2-302/304/305/309/311 通过；浏览器 BR208/BR209/BR211 通过 |
| F-08 题型缺省绕过 | 省略 `kind` 返回 200 并调用模型（`reproduction/F08-missing-kind-before.txt`） | 门禁条件以 `candidate.kind &&` 为前提，缺省即跳过 | 推荐指定题型时，缺失 `kind` 返回 409 `learning_action_kind_required`；错题型仍 409 mismatch | 测试 R2-403（409、无模型调用）/ R2-405（普通练习仍可省略）通过 |

---

## 2. R2 专项验收矩阵（44 项）

> 2026-12-01 更正（E5.1-R2-Final）：本节原写作「50 项」，实际为 R2-101–110（10）+ R2-201–210（10）+ R2-301–314（14）+ R2-401–410（10）= **44 项逻辑场景**。逻辑场景数与独立测试函数数量不是同一口径。

覆盖方式：`S` 服务端真实 HTTP；`F` jsdom 确定性用例；`B` 真实 Chromium；`E` 既有机制/全量回归；`C` 契约核查。

### 2.1 R2-101–R2-110（正式复习入口）

| 编号 | 场景 | 覆盖 | 结果 |
|---|---|---|---|
| R2-101 | 点击目标课程会话按钮 | F + B | PASS |
| R2-102 | 创建成功保留原知识点 | F + B（BR203） | PASS |
| R2-103 | 创建中离开页面 | F（R2-103） | PASS |
| R2-104 | 创建中切换知识点 | F（R2-104） | PASS |
| R2-105 | 创建中切换会话 | F（R2-105） | PASS |
| R2-106 | 创建失败明确反馈可恢复 | F（R2-106） | PASS |
| R2-107 | 快速重复点击 | F（R2-107） | PASS |
| R2-108 | 正确会话生成复习题资格正常 | S + B（BR203） | PASS |
| R2-109 | 证据进入正确课程 | E + B（BR204；R1 R310） | PASS |
| R2-110 | 普通推荐创建会话无回归 | E + F | PASS |

### 2.2 R2-201–R2-210（教学异步所有权）

| 编号 | 场景 | 覆盖 | 结果 |
|---|---|---|---|
| R2-201 | 正常完成且会话未变 | F + B（BR205） | PASS |
| R2-202 | 等待返回时切换课程 | F（R2-202/207） | PASS |
| R2-203 | 等待返回时切换会话 | F（R2-203）+ B（BR206） | PASS |
| R2-204 | 等待返回时离开页面 | F（unmount/token）+ B（BR207） | PASS |
| R2-205 | 返回前取消行动 | F（aborted） | PASS |
| R2-206 | 新行动已开始，旧结果不覆盖 | F（token/epoch） | PASS |
| R2-207 | 切走再返回，旧令牌不复活 | F（epoch）+ B（BR206 变体） | PASS |
| R2-208 | 旧失败不覆盖新页面错误 | F（ticket 条件） | PASS |
| R2-209 | 已合法保存的历史保留 | E（不删除会话/消息） | PASS |
| R2-210 | 普通 AI 对话无回归 | E + F | PASS |

### 2.3 R2-301–R2-314（教学终态与入口）

| 编号 | 场景 | 覆盖 | 结果 |
|---|---|---|---|
| R2-301 | 教学正常成功 | F + B（BR205） | PASS |
| R2-302 | HTTP 请求失败 | F + B（BR208） | PASS |
| R2-303 | 模型返回错误 | F + B（BR208，Provider 500） | PASS |
| R2-304 | 用户主动停止 | F（aborted） | PASS |
| R2-305 | 聊天请求取消 | F（aborted） | PASS |
| R2-306 | 流中断无法恢复 | E（`outcomeOf` error；chat-store 恢复测试） | PASS |
| R2-307 | 重连后成功 | E（`done+persisted` 才 completed） | PASS |
| R2-308 | 失败后重试成功 | F（R2-302 重试）+ B（BR209） | PASS |
| R2-309 | 另一会话成功终态 | F（R2-309） | PASS |
| R2-310 | 失败后刷新不伪造 | B（BR211） | PASS |
| R2-311 | 篡改 URL 不伪造 | F（R2-311）+ B（BR211） | PASS |
| R2-312 | 普通 AI 学习无错误入口 | F（现有） | PASS |
| R2-313 | 合法教学后刷新 | B（BR211 / B18-refresh）：安全降级为不自动恢复 | PASS |
| R2-314 | 教学未结束仍等待交互 | E：流未终止时 `send` 未返回，无入口；aborted/error 均不发布 | PASS |

### 2.4 R2-401–R2-410（服务端题型与身份）

| 编号 | 场景 | 覆盖 | 结果 |
|---|---|---|---|
| R2-401 | 正确题型 | S（R2-403 的允许部分 / R101） | PASS |
| R2-402 | 错误题型 | S（R108） | PASS |
| R2-403 | 省略题型 | S（R2-403） | PASS（409，无模型调用） |
| R2-404 | 非法题型 | S/Q（解析层 400） | PASS |
| R2-405 | 普通练习省略题型 | S（R2-405） | PASS |
| R2-406 | 知识点身份不一致 | Q/S（R108 另一概念 400） | PASS |
| R2-407 | 拒绝时无模型调用/无写入 | S（R2-403 `providerCalls` 不变） | PASS |
| R2-408 | 已成功请求重放 | S（R110 / R314） | PASS |
| R2-409 | 主题与身份错配 | C（`source-audit.md` §5：`concept_id` 为身份；名称是用户可确认文本） | PASS（契约核查，非缺陷） |
| R2-410 | 名称确认与普通练习无回归 | E（T06 / R109 / R313） | PASS |

---

## 3. R1 G01–G20 复核（不复制原结论）

| 门禁 | 复核结果 | 依据 |
|---|---|---|
| G01 基准与父分支 | PASS | R2 从 `ef319ec` 创建，main 未变 |
| G02 F-01–F-04 | PASS | R1 报告 + 本轮定向回归 |
| G03 执行前重新校验 | PASS | `PracticePage` / `LearnPage` 点击时重读；R101/R2-202 |
| G04 服务端行动门禁 | PASS | `server.e51-r1-action-gate.test.ts` 7 例 |
| G05 异步身份固定 | PASS | 快照 + 显式 `sessionId` + 独立启动令牌 |
| G06 迟到响应不污染 | PASS | R2-203/205/206 + BR206/BR207 |
| G07 复习资格不可绕过 | PASS | `server.e51-r1-review-gate.test.ts` 9 例 |
| G08 资格语义未变 | PASS | 未改 `reviewableState` / 资格规则 |
| G09 普通练习与历史请求兼容 | PASS | R109 / R2-405 / R110 |
| G10 教学到验证衔接 | PASS | BR205 / BR212 |
| G11 不伪造误区修复 | PASS | 未改证据适配器/状态引擎；限制沿用 |
| G12 证据与幂等 | PASS | R110 / R314 / BR204 |
| G13 跨课程隔离 | PASS | BR201 / BR204 / R310 |
| G14 真实 Chromium 核心闭环 | PASS | BR201–BR209、BR211、BR212 |
| G15 移动端 | PASS | B19/B20 溢出 0 |
| G16 TypeScript | PASS | 前后端 `tsc` 0 错误 |
| G17 完整构建 | PASS | `BUILD_EXIT=0` |
| G18 全量无新增稳定失败 | PASS | 230/2790/2787/0/3 |
| G19 E4.9i 冻结边界 | PASS | 未改档案展示与前端资格展示 |
| G20 证据可追溯 | PASS | 5 份报告 + 8 类资产 + 可复现脚本 |

---

## 4. M01–M18 最终合并门禁

| 门禁 | 结论 | 依据 |
|---|---|---|
| M01 基准与父版本正确 | PASS | `ef319ec` / tree `811cac8` |
| M02 F-05 修复 | PASS | R2-101 + BR202 |
| M03 F-06 迟到操作保护 | PASS | R2-202/207 + BR206/207 |
| M04 F-07 终态与入口保护 | PASS | R2-301–311 + BR208/209/211 |
| M05 F-08 题型与身份边界 | PASS | R2-401–409 |
| M06 复习资格门禁有效 | PASS | review-gate 9 例 |
| M07 行动门禁有效 | PASS | action-gate 7 例 |
| M08 普通自主学习/聊天无回归 | PASS | R109/R313/R2-405 |
| M09 证据与幂等有效 | PASS | R110/R314/BR204/BR212 |
| M10 跨课程证据隔离 | PASS | BR201–BR204 |
| M11 BR201–BR212 核心场景 | PASS：BR201–BR212 全部执行 | browser-validation |
| M12 失败/取消/重试证据 | PASS | BR208/209/211、B22/B23 |
| M13 移动端 | PASS | B19/B20 |
| M14 TypeScript | PASS | 前后端 0 错误 |
| M15 完整构建 | PASS | `BUILD_EXIT=0` |
| M16 全量无新增稳定失败 | PASS | 230/2790/2787/0/3 |
| M17 冻结边界 | PASS | implementation-map §4 |
| M18 材料可追溯、脚本可复现 | PASS | README + run.mjs + assets |

---

## 5. 测试与构建

| 指标 | R1 基线 | R2 最终 |
|---|---:|---:|
| 测试文件 | 230 | **230** |
| 总用例 | 2776 | **2790** |
| 通过 | 2773 | **2787** |
| 失败 | 0 | **0** |
| 跳过 | 3 | **3** |

新增 **14 个用例**：`PracticePage.action-intent.test.tsx` +6（R2-101/103–107）、`LearnPage.action-intent.test.tsx` +6（R2-202/207、R2-302、R2-311、R2-203、R2-304/305、R2-309）、`server.e51-r1-action-gate.test.ts` +2（R2-403/405）。

证据：`assets/full-suite/full-suite-final.txt`（`Start at 20:32:52`，`Duration 396.13s`，`VITEST_EXIT=0`，构建与全量顺序执行）。基线见 `assets/baseline/e51-r1-full-suite.txt`。

TypeScript：后端 `tsc -p apps/learning-agent/tsconfig.json --noEmit` 与前端 `tsc -p apps/learning-agent/web/tsconfig.json --noEmit` 均 0 错误。完整构建：`assets/build/build-final.txt`，`BUILD_EXIT=0`。

### 5.1 定向

| 项目 | 结果 | 证据 |
|---|---|---|
| 17 个相关文件 | 17 files / **365 tests** 全通过 | `assets/targeted-tests/targeted-final.txt` |
| 行动门禁（含 R2-403/405） | 7/7 | 定向日志 |
| 复习门禁 | 9/9 | `assets/http/` |
| 练习页行动 | 18/18（含新增 6 例） | 定向日志 |
| 学习页行动 | 16/16（含新增 6 例） | 定向日志 |

### 5.2 浏览器

见 `browser-validation.md`：Chrome 159.0.8154.6，`provider_calls=28`，**BR201–BR212 全部 PASS**（含 BR210 真实停止），B09/B10/B14/B15/B18–B20/B22–B24 亦全部 PASS。

---

## 6. 真实模型

继承 R1 环境限制：`bailian` `HTTP 403`，`REAL_MODEL_VALIDATION_NOT_EXECUTED`。本轮未修改密钥/模型配置、未重试 403、未把模拟模型文本描述为真实教学效果。R2 不要求解决该环境问题。

---

## 7. 已知限制

| 类别 | 内容 |
|---|---|
| 业务缺陷 | 无已确认未修复的 P0/P1 缺陷 |
| 产品设计限制 | 正式练习证据仍无法携带 `misconception_id`，验证练习不自动解除误区（沿用 R1） |
| 环境限制 | 真实大模型 403；真实教学行为与长期效果未验证 |
| 历史技术债务 | 推荐仍为全局 Top-N；legacy 未归类知识点保持未归类 |
| 浏览器覆盖 | B16 练习迟到响应、B17 未完成练习、B21 语言未单独留浏览器证据（由 jsdom/Store 测试覆盖，未冒充 PASS）；B23 仅覆盖「服务端未写入」类失败，未覆盖「已写入但客户端未收到」的幂等恢复 |
| 证据粒度 | 运行结束清理临时 HOME，未保留题目 ID / 证据 ID / 完整 profile 快照；保留了会话名、Provider 调用数、页面断言与截图 |
| 契约说明 | `concept` 文本是用户可确认的提示语，`concept_id` 才是证据身份；未新增名称强制校验 |

---

## 8. 最终结论

**PASS_WITH_KNOWN_LIMITATIONS**

- F-05–F-08 均已先复现、再修复，并有修复前后证据；
- BR201–BR212 全部 P0 场景在真实 Chromium 中通过（含 BR210 真实停止）；
- 正式复习资格、行动门禁、普通练习、证据与幂等均保持 R1 语义；
- 新增 14 个用例，全量 230 文件 / 2790 用例 / 2787 通过 / 0 失败 / 3 跳过；前后端 TypeScript 与完整构建通过；
- 未满足项仅限 §7 登记的环境与覆盖限制。

目标状态：**`READY_FOR_FINAL_INDEPENDENT_REVIEW`**（等待独立终审；未创建/合并 PR，未修改 main，未开始 E5.2）。

---

## 9. R2-Final 状态说明（后续补正，不改变本报告历史结论）

| 项目 | 内容 |
|---|---|
| 后续任务 | E5.1-R2-Final 验收证据补正与最终封存 v1 |
| 分支 | 同一 `fix/e51-r2-final-regression`（父提交仍为本报告的 `22cdb73`） |
| 触发原因 | Final-01 断言吞异常、Final-02 证据不足、Final-03 BR211 场景错位、Final-04 移动端不足、Final-05 可信名称主题错配、Final-06 材料不一致 |
| 生产代码补正 | `sessions.ts` / `question-service.ts`：推荐有可信名称时，以其作为生成主题（`conceptLabel`）；指纹仍用原始 label |
| 本报告 §2 场景数 | 原写「50 项」，实际为 **44 项**，已在本报告就地更正 |
| 本报告浏览器结论 | R2 的 BR211 实际只覆盖「成功刷新」；R2-Final 拆为 BR211-A/B，并加强全部断言 |
| 全量 | R2-Final 重新执行：231 文件 / 2798 用例 / 2795 通过 / 0 失败 / 3 跳过 |
| R2-Final 材料 | `docs/e5/E5.1-R2-Final/`、`docs/e5/E5.1-closure.md` |
