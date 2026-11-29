# E4.9i-Final-R1-Evidence 补正记录

| 项 | 值 |
| --- | --- |
| 任务 | E4.9i-Final-R1-Evidence（验收证据补正，不新增功能） |
| 分支 | `fix/e49i-profile-course-scroll`（沿用，未新建分支） |
| 补正前 HEAD | `19ac08b5a42f9b5c80fefd685bbe82d237c76de5` |
| 补正后 HEAD | 见 `git log -1`（本文件随提交推送，无法写入自身哈希） |
| 生产代码改动 | **零**（`git diff 19ac08b...HEAD -- apps/` 为空） |
| 结论 | **PASS_WITH_KNOWN_LIMITATIONS** |

---

## 1. F01：全量测试日志中的未展开模板变量

### 1.1 原始日志是否恢复

**是。** `.tmp/final-r1-full2.txt` 仍在本机，153,663 字节，就是补正前报告引用的那次运行：

| 项 | 值 |
| --- | --- |
| 命令 | `npx vitest run` |
| 开始时间 | 22:03:12（日志内自带） |
| 退出状态 | 0（启动它的 shell 记录了 `exit=0`） |
| 运行时长 | 741.69s（日志内自带） |
| 环境 | Windows；Vite 已停（5193 无监听）；无 Playwright 浏览器 |

### 1.2 真实汇总（逐字取自原始日志）

```text
 Test Files  218 passed (218)
      Tests  2667 passed | 1 skipped (2668)
   Start at  22:03:12
   Duration  741.69s (transform 53.97s, setup 72.51s, collect 948.13s, tests 2975.65s, environment 720.57s, prepare 188.19s)
```

与报告登记值一致（218 / 2668 / 2667 / 0 / 1）。**没有为了让数字对齐而删改测试**；
`+2 通过 / −2 跳过` 的原因是 `static-serve.test.ts` 两条 `it.skipIf(!fileSymlinks.supported)`
用例本次实际执行并通过，总数 2668 未变。

### 1.3 处理

- `test-log.txt` §8 已用上述原文替换模板变量，并标注来源、开始时间、退出状态与环境。
- 原始输出完整复制到 `evidence-supplement/full-suite-output.txt`（含来源头，ANSI 已去除，其余逐字）。
- 未重新执行全量：原始日志可用，重跑只会引入新的不确定性。

---

## 2. F02：浏览器清理警告

### 2.1 原始警告是否恢复

**是。** `.tmp/final-r1-browser2.txt` 保留着那次运行的完整输出。

| 项 | 值 |
| --- | --- |
| 警告数量 | **2**（原文计数，不是手填） |
| 原始文本 | 两段 `Task was destroyed but it is pending!` + `task: <Task pending name='Task-791' …>` / `Task-2773` |
| 发生位置 | `playwright/_impl/page.py:348` 的 `Page._on_route()` |
| 发生时机 | 解释器退出阶段（`main()` 已返回） |
| 场景是否已完成 | 是：`OK: 24 scroll scenarios + 44 regression entries` 已打印 |
| 指标是否已写入 | 是：`scroll-metrics.json` 含 24 + 44 条 |
| 脚本退出状态 | 该次运行未单独记录；OK 行与指标文件是完成证据 |
| 重定向文件中的顺序 | 警告在 OK 行**之前**——stdout 有缓冲、stderr 无缓冲的顺序假象 |

### 2.2 处理

- `test-log.txt` §9 用原始两段文本替换 `{warn_count}`，并写明数量、位置、时机、顺序原因与退出状态。
- 完整输出复制到 `evidence-supplement/browser-output.txt`。
- **不**重构 Playwright 清理机制，**不**声称警告已修复；它属于测试工具层限制。
- 补证运行（SC25/SC26）单独记录了 `exit=0` 且无警告，明确区分历史运行与补证运行。

---

## 3. F03：首次全量运行两项失败的表述

首次运行（742.85s）失败两项，均在本轮未修改的文件中：

| 编号 | 文件 / 用例 | 错误 |
| --- | --- | --- |
| F03-A | `server.learning-http.test.ts > persists the first auto-generated title for a brand-new session` | `AssertionError: expected undefined to be truthy` |
| F03-B | `memory/learner/acceptance-regressions.test.ts > does not trust an index whose entries were emptied` | `Error: Test timed out in 20000ms.` |

### 3.1 修正后的结论

- 两项都发生在未修改代码中；
- 两项在单独复跑时**未复现**（2 文件 / 33 通过）；
- 干净全量复跑为 2667 通过 / 0 失败 / 1 跳过；
- 首次运行耗时接近 P2-7 的两倍，**资源竞争是可能原因，但未采集 CPU/内存实测数据，不能确认是根因**；
- **不**认定为已修复，**不**并入历史 K-03（签名不同）。

### 3.2 K-04 登记

新增 `P2-7-assets/final-r1/known-issues-supplement.md`：

| 项 | 内容 |
| --- | --- |
| 编号 | K-04 |
| 状态 | OBSERVED_NOT_REPRODUCED |
| 首次失败 | 2 项（原始断言与超时文本保留） |
| 单独复跑 | 33/33 |
| 干净全量复跑 | 2667 通过 / 0 失败（有原始日志） |
| 根因 | 未确认 |
| 可能原因 | 环境资源竞争（未实测） |
| 处理 | 持续观察；若再次出现需升级排查 |
| 生产代码 | 未修改 |

原 `P2-7-assets/known-issues.md` 未改动，K-01/K-02/K-03/L-01/L-02 原样保留。

---

## 4. T04：移动端底部可达性补证（SC25/SC26）

原 SC16/17/19 只证明"触摸能改变 `scrollTop`"；本轮补两个"连续触摸到真正底部"的场景。

| 编号 | 视口 | 触摸次数 | `clientHeight` / `scrollHeight` | `scrollTop` | 最大滚动 | 底部卡片 |
| --- | --- | ---: | --- | --- | --- | --- |
| SC25 | 390×844 | 6 | 557 / 2587 | 0 → **2030** | 2030 | 教学偏好完整可见，无祖先裁剪 |
| SC26 | 320×640 | 8 | 353 / 2659 | 0 → **2306** | 2306 | 教学偏好完整可见，无祖先裁剪 |

- 方法：重复 CDP `Input.dispatchTouchEvent` 滑动，直到 `scrollTop` 不再变化；**没有直接写 `scrollTop`**。
- 底部判定：`scrollHeight − clientHeight − scrollTop = 0`（≤2），最后一张卡片 `insideScrollport = true`，
  `clippedBy = []`。
- 其他：可滚动容器 1 个，无横向溢出，`pageErrors = []`。
- 证据：`evidence-supplement/mobile-bottom-metrics.json`、`sc25-390-bottom.png`、`sc26-320-bottom.png`；
  运行记录 `evidence-supplement/supplement-run-output.txt`（exit=0，无警告）。
- 未发现真实移动端滚动缺陷，因此不需要扩大生产代码修改范围。

### 4.1 累计场景数

| 组 | 数量 | 执行 |
| --- | ---: | --- |
| SC01–SC24 | 24 | 一次脚本运行 |
| SC25–SC26 | 2 | 单独补证运行 |
| 历史回归 | 44 | 与 24 场景同一次运行 |
| **累计独立证据** | **70** | 分两次运行，不声称单次跑完 70 个 |

---

## 5. 模板变量与文档一致性

| 检查 | 结果 |
| --- | --- |
| `test-log.txt` 中是否有 `{summary(...)}` / `{warn_count}` | 无（`grep` 为空） |
| 验收报告重复的「7. 测试与构建」标题 | 已删除重复项 |
| 报告 / 日志 / 指标 / PR 描述数字一致 | 24 / 2 / 44 / 70、2667 / 0 / 1、469、44/44 |
| K-01、K-02、K-03、L-01、L-02 | 保留，未删改 |
| 模拟 API 证据边界 | 保留并在各文件重复声明 |
| 是否把工具警告写成应用缺陷 | 否，明确标注为测试工具层限制 |

报告新增：§5.5 移动端补证、§6.1 累计证据、§9 的 K-04、§10 的补正 HEAD 与零生产差异。

---

## 6. 冻结范围核查

```bash
git diff --stat 19ac08b...HEAD
git diff 19ac08b...HEAD -- apps/
```

第二条必须为空（本轮提交后执行，输出为空）。本轮提交只包含：

```text
docs/ui-redesign/phase5/Final-R1-scroll-acceptance.md
docs/ui-redesign/phase5/Final-R1-pr-body.md
docs/ui-redesign/phase5/Final-R1-evidence-correction.md
docs/ui-redesign/phase5/P2-7-assets/final-r1/test-log.txt
docs/ui-redesign/phase5/P2-7-assets/final-r1/known-issues-supplement.md
docs/ui-redesign/phase5/P2-7-assets/final-r1/evidence-supplement/*
docs/ui-redesign/phase5/scripts/qa_profile_scroll.py   （新增 SC25/SC26）
```

`shell.css` 与独立终审 HEAD 完全一致。

---

## 7. 门禁

| 门禁 | 条件 | 结果 | 依据 |
| --- | --- | --- | --- |
| E01 | 最终全量汇总有真实证据 | **PASS** | 原始日志 + `evidence-supplement/full-suite-output.txt` |
| E02 | 模板变量正确处理 | **PASS** | 已用原文替换，`grep` 无残留 |
| E03 | 清理警告如实记录 | **PASS** | 2 条原文、位置、时机、顺序原因、退出状态 |
| E04 | 首次失败与复跑证据完整 | **PASS** | 两次失败原文 + 单独 33/33 + 干净全量 |
| E05 | K-04 独立登记 | **PASS** | `known-issues-supplement.md`，未并入 K-03 |
| E06 | 移动端底部可达性 | **PASS** | SC25/26 真实触摸到 max scroll，卡片完整可见 |
| E07 | 日志、指标、报告一致 | **PASS** | 数字与文件互相引用，已核对 |
| E08 | 历史证据未覆盖 | **PASS** | 只新增 `final-r1/` 与补正文档 |
| E09 | 生产代码零新增修改 | **PASS** | `git diff 19ac08b...HEAD -- apps/` 为空 |
| E10 | 最终结论准确 | **PASS** | PASS_WITH_KNOWN_LIMITATIONS |

---

## 8. 最终判定

**PASS_WITH_KNOWN_LIMITATIONS**

- 证据补正完成，G11（测试构建）与 G13（证据完整）具备可追溯依据。
- 未修改任何生产代码，`shell.css` 与独立终审 HEAD 一致。
- K-01/K-02/K-03/L-01/L-02 保留，新增 K-04（OBSERVED_NOT_REPRODUCED）。
- PR 仍未创建（环境无 GitHub 认证），详见验收报告 §11；E4.9i 正式封存未执行。
