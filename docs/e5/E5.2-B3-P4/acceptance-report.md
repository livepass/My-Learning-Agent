# E5.2-B3-P4 误区修复、证据解释、人工确认与主动复核用户闭环

## 结论

**PASS**：五个特性（A–E）全部落地；U01–U13 在真实 HTTP 路由 + 隔离数据目录下通过；全量测试与构建通过；默认策略未改动（仍为 `off`），关闭确认与复核都由服务端重新校验。

---

## 1. 基线

- 分支：`feat/e52-b3-p4-user-loop`
- 起点：`70f09ce`（E5.2-B3-P2-R1，已关闭误区复核链路修复），并合并 `cd4bf4d`（E5.2-B3-P3，诊断状态一致性）。两者文件不重叠。
- 依赖的两个验收结论：P2-R1 **PASS**（复核凭据可生成并提交）、P3 **PASS**（`status` / `diagnosis_state` 在六条路径一致，`proposed_resolved` 可作为唯一建议关闭依据）。

---

## 2. 实现前的检查结果

| 检查项 | 结论 |
| --- | --- |
| 现有档案页误区区 | `LearnerProfilePanel` 内联 `MisconceptionsSection` / `MisconceptionRow`，只显示描述、概念 id、状态下拉与严重度；无课程名、无证据计数、无最近诊断 |
| 现有练习反馈 | `PracticeFeedback` 只有分数；`PracticeDiagnosis` 只有结论徽标与服务端措辞；`PublicAttemptView` 不暴露提示/看答案 |
| 学习者画像类型 | 服务端已下发 `diagnosis_state`、`manual`；前端 `Misconception` 类型缺失这两个字段 |
| 复核接口 | `POST /api/sessions/:id/learning/review-target` 已存在（P2），前端无封装 |
| 课程/会话绑定 | `GET /api/courses/:id/sessions` 只返回与该课程绑定的会话，可直接作为复核对会话的合法来源 |
| 策略读取 | 存储层有 `setDiagnosisPolicy`，没有读取入口，前端无从说明「当前未开启自动修复」 |

---

## 3. 接口变更（最小扩展）

### 新增

| 接口 | 用途 | 写？ |
| --- | --- | --- |
| `GET /api/learner/misconceptions/evidence` | 档案页列表一次读取：每条误区的状态、可计数独立正确项、最近证据时间、最近诊断结论、提案标记、完整性边界，以及当前策略 | 否 |
| `GET /api/learner/profile/misconceptions/:id/evidence?concept_id=` | 单条误区的逐行证据（分类由折叠层 `qualifyFoldEvent` 给出），供「查看相关证据」 | 否 |
| `POST /api/learner/profile/misconceptions/:id/confirm-closure` | 人工确认关闭：服务端重新校验记录身份与 `proposed_resolved` 仍成立后再写 `resolved` | 是（经 `mutateProfile` + `nextManualStamp`，与档案编辑器同一写路径） |

### 字段扩展

- `PublicAttemptView` 增加 `exposure: { hint_used, answer_revealed }` 与 `evidence: { qualification, can_count_as_independent }`。只有「是否用过提示 / 是否看过答案」两个布尔，提示原文与参考答案仍不下发。
- 前端 `Misconception` 类型补齐 `diagnosis_state`（`rule_version` / `applied_seq` / `cycle_items` / `proposed_resolved` / `integrity_error_seq`）与 `manual`。

### 未新增

- 没有新增持久化文件、没有第二个状态机、没有新的写入路径。确认关闭复用既有手动状态戳；复核复用既有 `review-target` → `questions/generate` → `attempts` → `finalize` 链路。

---

## 4. 特性实现

### A 档案页误区区

`react/profile/MisconceptionCard.tsx` 逐条显示：所属课程、知识点、描述、状态、最近证据时间、可计数的独立正确项数、最近一次诊断结论，以及可用动作。

- 状态文案改为：`active` 仍存在误区 / `repairing` 正在修复 / `resolved` 已确认修复 / `stale` 需要重新确认。
- 数据缺失时显示「暂时无法读取」，不显示 `0`。
- 不展示任何掌握概率；`severity` 仍是手动编辑字段，不进入结论措辞。
- 文案集中在 `react/profile/misconception-copy.ts`，按状态给出不同句子，避免一个状态沿用另一个状态的措辞。

### B 练习诊断解释

`PracticeDiagnosis` 增加两行事实，只在存在合法目标与有效诊断时出现：

- 本次作答是否使用提示 / 是否查看答案；
- 本次作答能否计入独立修复证据（取值来自服务端折叠分类，不由分数推导）。

并固定一句：诊断结论只来自这道题的专项判断，与总体评分相互独立。普通题目（`not_assessed`）仍然不渲染该区块。

### C 人工确认

当服务端返回 `proposed_resolved` 时，卡片显示既定文案「你已经独立完成两道不同的针对性验证题，目前的证据支持该误区可能已经修复。」并提供四个动作：查看相关证据 / 确认已修复 / 暂不确认 / 继续练习。

- 没有自动确认。
- 确认走 `confirm-closure`，服务端在写权限内重新校验记录身份与提案；提案已失效返回 409，页面显示服务端的拒绝原因并重新读取。
- 前端不写证据、不写状态文件。

### D 主动复核

`useMisconceptionReview` + `MisconceptionReviewPrep` 走完整链路：选中误区 → 确认课程 → 选择/新建合法课程会话 → 请求 `review-target` → 展示服务端确认的目标 → 显式点击生成 → 答题 → 评分 → 用户确认记录 → 刷新档案。

- 与知识点到期复习分开：独立 URL intent `misconception_review`，不使用 `review` intent。
- 进入页面不调用模型、不生成题目。
- 目标无效时显示服务端原因（例如仍在修复中、跨课程），不降级为普通练习。
- 切换页面 / 课程 / 会话时 bump ticket，旧请求不能污染新页面。
- 修复了一个真实缺陷：此前刷新带 `session` 的复核地址不会重新打开该会话，题目会消失；`navigation.ts` 的 `syncSessionFromLocation` 现在把 `misconception_review` 也视为可恢复的深链。
- 复核页的徽标、提示语与记录文案使用「复核」而不是「复习」，避免两种行为共用一套措辞。

### E 记录后的证据说明

`RecordedEvidenceNote` 只在已完成且带有效诊断的作答上出现，说明：记录了什么、结论如何分类、状态是否变化、依据，以及为什么没有变化。`off` 策略下如实说明「当前没有开启自动修复策略」，不把「状态没变」说成对证据的判断。复核关闭记录时说明这次只补充证据，不需要重新修复。

---

## 5. 默认策略与可选策略

- 生产默认 `memory.diagnosisState = "off"`，本次未改动。
- `off` 下：证据照常记录，状态不自动变化；界面明确显示这一点。
- `repairing` / `suggest` / `reactivate` 仍是显式开关；`suggest` 才会产生 `proposed_resolved`，`reactivate` 才会自动重开已关闭记录。任何策略都不会自动写 `resolved`。

---

## 6. 验收结果

### 端到端（`server.e52-b3p4-user-loop.test.ts`，真实 HTTP）

| 用例 | 覆盖 |
| --- | --- |
| U01 | 档案证据视图返回状态、计数与策略，不重新推导 |
| U02/U03 | 进行中误区不能复核；跨课程复核被拒 |
| U04/U05/U06 | 复核题生成、作答、证据落到同一记录，且不重开记录 |
| U07 | 记录后的 `exposure` 与 `evidence` 口径公开 |
| U08 | 两次不同题目的复核计入 2 个独立项，已关闭记录只被佐证、不产生提案 |
| U08b | 对已关闭记录再次确认：无变化、不写盘 |
| U09 | 无有效提案时确认被拒，画像不变 |
| U10 | 复核不能冒充到期复习；普通题不会继承目标 |
| U11 | 切换会话后旧目标不能在新会话生成 |
| U12 | 归档会话拒绝复核且历史完好 |
| U13 | 证据视图报告折叠实际读到的独立性事实 |

### 前端组件测试

| 文件 | 用例数 | 关注点 |
| --- | --- | --- |
| `profile/MisconceptionCard.test.tsx` | 9 | 四个状态文案、单项不算修复、缺失显示未知、提案才出现确认、确认走专用接口、只在已关闭时给复核、`off` 策略如实说明、完整性边界、手动编辑归属 |
| `pages/practice/PracticeDiagnosis.evidence.test.tsx` | 6 | 提示/看答案口径、独立计入口径、无 attempt 时不猜、分数不等于诊断 |
| `pages/practice/RecordedEvidenceNote.test.tsx` | 5 | `off` 如实说明、提案等待确认、未记录不渲染、普通题不渲染、描述变化时如实报告 |
| `pages/practice/MisconceptionReviewPrep.test.tsx` | 6 | 展示记录/课程/会话、未关闭不能复核、无课程不能复核、请求目标后原样展示、服务端拒绝并重读、进入不自动生成 |
| `server/routes/learner.misconception-evidence.test.ts` | 10 | 证据计数与分类、hint 不计入、歧义 409、缺失 404、确认成功/拒绝/身份变化/提案失效/重复确认 |

### 汇总

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 全量测试 | `npx vitest run` | **270 个文件通过；3354 通过、3 跳过、0 失败** |
| 构建 | `npm run build` | 通过（后端 tsc + 前端 vite） |
| 静态 | `git diff --check` | 无输出 |

未跳过、未删除、未降低任何相关断言。

---

## 7. 界面验收

已用真实服务（隔离 `.tmp/p4-verify` 目录 + 确定性 fixture provider）验证，截图见 `assets/`：

| 截图 | 场景 |
| --- | --- |
| `04-profile-closure-proposal-light.jpg` | 档案页提案卡片（四个动作） |
| `05-profile-evidence-expanded-light.jpg` | 展开相关证据 |
| `01-profile-768-light.jpg` / `06-profile-320-dark.jpg` | 768 亮色 / 320 暗色 |
| `02-practice-feedback-dark.jpg` / `03-practice-feedback-768-dark.jpg` | 练习诊断解释（1280/768，暗色） |
| `07-review-prep-target-missing.jpg` | 复核准备：记录已不存在时的拒绝 |
| `08-review-prep-confirmed-target.jpg` | 复核准备：服务端确认目标 |
| `09-review-question-recorded.jpg` | 复核题已作答并记录 |

验证覆盖：320/375/768/1280 宽度、亮/暗主题、长中文描述（卡片换行）、课程名缺失显示「未归类」、无诊断、无会话、请求失败、重复点击、会话切换、刷新恢复。

---

## 8. 已知限制

- 提示与看答案目前只有布尔事实：仓库尚未提供前端提示/揭示端点，因此真实 HTTP 路径下的作答恒为 `hint_level: 0`；带提示与看答案的分支由折叠层单元测试与 `learner.misconception-evidence.test.ts` 覆盖。
- 复核目标与生成是两次写入（目标写入会话记录、题目写入会话记录），中间靠服务端在写入边界内二次校验；没有跨存储事务，与既有 B1/B2 边界一致。
- `409` 拒绝时页面重新读取记录，不自动重试。
- 档案页「继续练习」跳的是普通练习入口，不会重新打开该误区。

---

## 9. 交付

- 分支：`feat/e52-b3-p4-user-loop`
- 未改动生产默认诊断策略（仍为 `off`），未调用真实付费模型，未进入下一轮功能。
- 只提交本任务文件；`.tmp_maas/`、`.tmp_repro/` 等无关本地文件保持未跟踪。
