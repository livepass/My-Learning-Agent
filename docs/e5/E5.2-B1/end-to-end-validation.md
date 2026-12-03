# E5.2-B1：端到端验证

真实 HTTP（`server.e52-b1-verification.test.ts`，真实 server 进程 + 确定性 Provider + 真实 L1 存储）
与浏览器（`assets/browser/run.mjs`，本机 Chrome + Playwright）。

## 1. 数据流图

```
                    模型提出                客户端提交              服务端解析                持久化
                    ────────                ────────                ────────                ──────
误区候选 id      ●  （模型可建议）      ●  （学习者点击）      ○  assert/resolve…        ✗
概念 / 课程      ✗                       ●  （可提交，被校验）  ●  会话绑定 + 画像        ✗
修复目标         ✗                       ✗                       ●  冻结快照              ● question.repair_target
offer_id         ✗                       ●  （回显）            ●  sha256(session,target)  ● pending_repair_target
题目文本         ●  （模型生成）                                ●  校验后保存            ● question.prompt
题目身份/评分    ✗                       ✗                       ●                        ●
验证目标展示     ✗                       ✗                       ●  publicQuestion        ● question.verification
作答             ●  （学习者文本）                                   ●  严格解析              ● attempt
```

`●` = 该环节产生或接受该字段；`○` = 只接受候选并复核；`✗` = 不接受。

## 2. E01–E10

| 编号 | 场景 | 测试 | 结果 |
| --- | --- | --- | --- |
| E01 | 正常正式目标链 | `E01/Q01/V02`（offer→出题→冻结→作答） | PASS（各阶段同一 identity） |
| E02 | 双误区隔离 | `E02/V06`（两个会话，各自目标；旧 offer 被拒） | PASS |
| E03 | 跨课程隔离 | `E03/Q07` | PASS（`course_mismatch`） |
| E04 | 来源未知降级 | `E04` + `B102…B108` | PASS（普通讲解，无正式邀请） |
| E05 | 目标失效 | `E05/Q05` | PASS（无题目） |
| E06 | 异步生成期间变化 | `Q06`（provider 屏障） | PASS（无题目） |
| E07 | 会话恢复 | `Q12/A06` + 浏览器 `B1-V03` | PASS |
| E08 | 普通学习回归 | `Q08/A07` + 既有 C1/B2/E5.1 套件 | PASS |
| E09 | 历史来源绕过 | `S01–S10` | PASS |
| E10 | B2/B3 可复用 | `Q12/A06`（从持久化题目直接读取 `repair_target`） | PASS |

## 3. 浏览器（工程功能验证，非真实模型效果）

脚本 `assets/browser/run.mjs`，日志 `assets/browser/browser-run.txt`，汇总
`assets/browser/browser-summary.json`，截图 4 张。

| 编号 | 断言 | 结果 |
| --- | --- | --- |
| B1-V01 | 正式验证题显示冻结目标（标签 + 描述），题目正文可见 | PASS |
| B1-V02 | DOM 不含 `misc_v2_`、ID 或 `rto_` offer 句柄 | PASS |
| B1-V03 | 重新打开会话后目标仍在（服务端持久化） | PASS |
| B1-V04 | 作答框可用并可输入 | PASS |
| B1-V05 | 普通练习没有验证区块 | PASS |
| B1-V06 | 390px 视口无横向溢出 | PASS |
| B1-V07 | 全程无页面异常 | PASS |

环境：Chrome（本机安装）、`playwright-core@1.65.0`（临时目录，不进入依赖）、服务端为真实
`server.ts`，Provider 为确定性 fixture。结论仅代表**工程功能**，不代表真实模型教学效果。
