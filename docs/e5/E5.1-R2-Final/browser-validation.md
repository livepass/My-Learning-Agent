# E5.1-R2-Final 浏览器验收（严格断言）

验证日期：2026-12-01
脚本：`docs/e5/E5.1-R2-Final/assets/browser/run.mjs`（说明见同目录 `README.md`）
日志：`assets/browser/browser-run.txt`
汇总：`assets/browser/browser-summary.json`
证据：`assets/browser/evidence.json`
负向检查：`assets/script-negative-check/negative-BR204.txt`

---

## 1. 环境与最终运行

| 项目 | 值 |
|---|---|
| 浏览器 | Google Chrome for Testing **159.0.8154.6** |
| 驱动 | `playwright-core@^1.65.1`（临时目录） |
| 服务端 | 真实 `server.ts`，端口 18971 |
| Provider | 确定性模拟 Provider，端口 18972 |
| 视口 | 1440×900、390×844、320×640 |
| Provider 调用 | **44** |
| 场景结果 | **37 个，0 FAIL**，`EXIT=0` |
| 课程 | 英语 `course_aeb2c294`、数学 `course_452bc909` |

运行脚本的 `browser-summary.json` 记录 `failures: 0`；进程退出码 0。

## 2. 严格断言策略（Final-01）

- 每个场景由 `step(id, fn)` 执行；`fn` 内使用 `node:assert/strict`；
- 生成/提交用 `page.waitForResponse` 校验 HTTP 状态与响应 JSON；
- 证据归属用 `/api/learner/profile` 与 `/api/courses/bindings/session/:id`；
- 任一断言失败 → 该场景 `FAIL` + `FAIL-<id>.png` + 最终 `EXIT=1`；
- 不存在 `.catch(() => {})` 后记 PASS 的路径。

### 2.1 负向验证

`R2_NEGATIVE_AT=BR204` 时，BR204 期望知识点被替换为 `concept_wrong`：

```text
FAIL BR204 negative-capable identity assertion
FAILURES 1
EXIT=1
```

同时保留 `FAIL-BR204.png`。这证明脚本能够把核心断言失败传递到场景结果与退出码，而不是吞掉后继续 PASS。

## 3. BR203 / BR204：正式复习身份与证据

| 项目 | 实际值 |
|---|---|
| 复习会话（课程 B） | `2026-12-01T07-20-36-807Z_01a2307a-14c6-7432-b17d-aa5b508bfef0.jsonl` |
| 题目 ID | `q_f28c8adbd9164314` |
| 题目知识点 | `concept_review` |
| 题型 / 复习标记 | `free_recall` / `review: true` |
| finalize | `replayed=false`、`attempt.stage=completed`、`profile_version 2→3` |
| 证据 | `ev5` + `evt_28ac620a` + `evd_0fe91285` |
| 证据课程 | `course_452bc909`（课程 B / 数学） |

说明：`evt_*` 是本次作答的 attempt 证据，`evd_*` 是派生投影；两者语义不同，`evt_*` 恰好 1 条，没有同一作答的重复证据。`ev5` 是隔离夹具的初始证据。

## 4. BR212：教学 → 验证练习 → 证据 → 建议

| 阶段 | 实际值 |
|---|---|
| S0 教学前 | profile v1；`concept_learn` evidence=`["ev1"]`；label=`misconception`；mastery=0.4；课程 `course_aeb2c294` |
| S1 教学后 | profile 仍 v1；evidence 仍 1 条（教学本身不写练习证据）；教学会话 `2026-12-01T07-19-51-008Z_01a23079-…jsonl` |
| S2 验证后 | profile v2；evidence=`["ev1","evt_e75c8804","evd_129271bc"]`；mastery=0.4238；label 仍 `misconception` |
| 题目 | `q_42f6cc7b20ea4860` / `concept_learn` / `application` |
| finalize | `replayed=false`、`stage=completed` |
| 建议 | `/api/learner/recommendations` 在 S0/S2 均成功读取；今日页展示最新建议 |

S2 的 `label` 仍是 `misconception`，这是正确结果：当前证据适配器不能把练习证据关联到具体误区，本轮不伪造误区修复。证明的是「证据写入、画像版本前进、建议重新计算、页面与服务端一致」。

## 5. BR211-A / BR211-B（Final-03）

| 编号 | 过程 | 结果 |
|---|---|---|
| BR211-A | 教学成功 → 入口存在 → 刷新 | 入口消失（`BR211A-success-reload.png`） |
| BR211-B | 教学失败 → 无入口 → **重试前刷新** | 刷新前后均无入口；重新开始按钮存在（`BR211B-before/after-reload.png`） |

`evidence.br211b` 保存失败前后 URL，二者一致；URL 不能证明教学成功。R2 原报告的 BR211 实际只覆盖 A，本轮已拆分并更正。

## 6. B23：证据失败与恢复

```text
评分完成
→ 注入 finalize 500
→ 页面失败，profile 证据数不变
→ 解除注入
→ 重试 finalize 200，replayed=false
→ 新增 evt_* 恰好 1 条
```

证据：`B23-evidence-failure.png`、`B23-evidence-recovered.png`、`profiles.B23_after`。

只覆盖「服务端未写入」类失败；「已写入但客户端未收到」未覆盖，如实登记。

## 7. BR206 / BR207：应用内切换（补充）

| 编号 | 操作 | 断言 |
|---|---|---|
| BR206 | 教学请求暂停 → 点击工作台「新建对话」（应用内，不是 `page.goto`）→ 释放 | 旧请求没有重新打开会话（`final=welcome`）；无验证入口 |
| BR207 | 教学请求暂停 → 点击侧栏「今日学习」（应用内）→ 释放 | 最终仍在 `page=today`；无验证入口 |

保存了「请求开始（paused）→ 用户切换 → 释放 → 最终状态」的顺序断言，不是只留最终截图。

## 8. 移动端 MF01–MF08

390×844 与 320×640 各执行 8 项，全部 PASS：

| 编号 | 实际动作 |
|---|---|
| MF01 | 复习不匹配提示可见；「新建练习会话」可见、启用、可滚动到 |
| MF02 | 真实点击创建课程 B 会话，binding 校验通过 |
| MF03 | 教学确认页信息完整，开始按钮可见且启用 |
| MF04 | 点击开始，真实收到教学回复 |
| MF05 | 点击验证入口，进入准备页 |
| MF06 | 验证确认页按钮可见、启用 |
| MF07 | 注入教学失败，错误可读，重试启用 |
| MF08 | 横向溢出 0 |

## 9. 其他 R1/R2 遗留补充

B09/B10 已真实生成诊断/迁移题目（响应 `kind` 校验）；B14 取消后 Provider 增量 0；B15 双击增量 1；B22 注入 502 后重试 200；B18 前进/后退可用、刷新不恢复入口；B24 档案/课程页渲染。

## 10. 未执行 / 限制

| 项目 | 原因 |
|---|---|
| B16 练习迟到响应 | 未单独构造；教学 BR206 已用真实暂停覆盖同类所有权 |
| B17 未完成练习保护 | 未单独构造浏览器场景（jsdom 覆盖） |
| B21 中英文切换 | 设置页语言控件未命中，未留截图（i18n 回归覆盖） |
| B23 第二类失败 | 未覆盖「已写入但客户端未收到」 |
| 真实模型 | Provider 403，未执行 |

## 11. 证据索引

- 50 张 PNG：44 张最终场景截图 + 6 张早期运行诊断（`FAIL-BR202/BR204/BR212/B23/MF02-390/MF02-320.png`，均为断言或契约修正前的失败记录；最终运行为 0 FAIL，未删除）；负向检查的 `FAIL-BR204.png` 另存 `assets/script-negative-check/`；
- `browser-summary.json`：37 条结果、0 失败、44 次 Provider 调用；
- `evidence.json`：S0/S1/S2、题目、finalize、BR204 前后、BR211-B URL、移动端溢出；
- `browser-run.txt`：逐场景 PASS/FAIL 与 HTTP 错误注入记录。
