# E5.2-A 受控实验

日期：2026-12-01
脚本：`apps/learning-agent/src/e52-a-misconception-audit.test.ts`
原始日志：`docs/e5/E5.2-A-Final/assets/original-test-logs/audit-run-original.txt`（原 `assets/controlled-tests/audit.log` 被 `.gitignore` 的 `*.log` 排除，未进入原提交；此为字节级副本，sha256 `e12db70b…`）
性质：纯函数 + 隔离内存画像；**未修改生产代码、未写真实用户数据**。

用例数：**35 个测试函数**（A01–A20 = 20，R01–R08 = 8，G0–G5 = 6，G1−G0 = 1）。日志中 `E52A {}` 观测行为 37 条（G0/G1 各多一次 `*-again` 复核 + 1 条 `G1-G0` 汇总），原报告“36”为统计错误，已更正。

---

## 1. 夹具

| 项目 | 值 |
|---|---|
| 课程 A | 英语同义替换（`course_a`） |
| 课程 B | Python 编程（`course_b`） |
| 知识点 A | `concept_a` = significant 与 important 的语境区别 |
| M1 | 认为 significant 和 important 在所有语境中都可以无条件互换 |
| M2 | 认为 significant 只能表示统计显著性 |
| M3 | 课程 B 的 Python 作用域误区（`concept_b`） |
| 初始状态 | 均为 `active`，`concept_a` 的 knowledge state 为 `misconception` |
| 证据 | `createLearningEvidenceEvent` 生成；默认 `application` / `correct` / `hint=0` / `conf=0.9` |
| 正式 B2 | `buildEvidenceFromAssessment` + 固定 attempt/rubric assessment |
| 时间 | `asOf = 2026-12-01T00:00:00.000Z` |

质量门槛（源码）：`correct + isRetrieval + hint<=1 + evaluator_confidence>=0.7 + evidenceWeight>=0.25`。

---

## 2. A01–A12：关联与质量

| 编号 | 条件 | 实际结果 | 解释 |
|---|---|---|---|
| A01 | correct，无 `misconception_id` | `changed=false`，M1 `active` | 无关联即不更新 |
| A02 | correct + M1 | `changed=true`，M1 `repairing`，证据 ID +1 | 合格证据可推进 |
| A03 | 同 concept，关联 M1 | M1 `repairing`，M2 `active` | 同知识点多误区相互独立 |
| A04 | ID 不存在 | `changed=false`，证据 ID 未追加 | 静默忽略，无非法状态 |
| A05 | ID 属于另一 concept | `changed=false`，M2 `active` | `concept_id` 必须同时匹配 |
| A06 | 课程 A 证据关联课程 B 的 M3 | `changed=false`，M3 `active` | 实质由 `concept_id` 阻断；`Misconception` 无 `course_id` |
| A07 | correct + 答案已揭示（`exposure`，hint 3） | M1 `active` | `isRetrieval=false`，不算检索 |
| A08 | correct，`evaluator_confidence=0.6` | M1 `active` | 低于 0.7 |
| A09 | hint 2 vs hint 1 | hint2 `active`，hint1 `repairing` | 提示等级参与门槛 |
| A10 | partial | M1 `active` | 部分正确不放行 |
| A11 | incorrect（从 repairing） | M1 `active` | 错误重新激活 |
| A12 | unknown | M1 `active`，证据 ID +1 | 只记录关联，不改状态 |

---

## 3. A13–A20：序列、人工保护、重放

| 编号 | 条件 | 实际结果 | 解释 |
|---|---|---|---|
| A13 | active → 合格 correct | `repairing` | 单步推进 |
| A14 | repairing → 第二次合格 correct | **仍 `repairing`** | **无自动 `resolved`** |
| A15 | repairing → transfer correct | **仍 `repairing`** | 迁移成功也不 resolved |
| A16 | repairing → incorrect | `active` | 可重新激活 |
| A17 | 人工 `resolved`（seq 100）→ 错误证据 seq 50 / seq 101 | seq50 保持 `resolved`；seq101 `active` | 人工保护按 `at_seq` |
| A18 | 同一 `evidence_id` 再次 apply | 第二次 `changed=false`，ID 不重复 | 幂等 |
| A19 | 正确证据修正为 unknown | 原测试只记录“状态停留在 repairing”，**未构造 correction 事件** | 已在 E5.2-A-Final 补测（A19F）：真实 correction 后 `repairing → active` |
| A20 | 同一 profile 两次投影 | 两次结果完全一致 | 只证明投影确定性；持久化重建见 E5.2-A-Final A20-F1–F5 |

### 3.1 A19/A20 的说明

原 A19 没有构造 correction 事件，原 A20 只是在同一内存画像上执行两次 `projectLearnerKnowledge`，两者都不能作为“修正/重建正确性”的证据。E5.2-A-Final 用隔离临时目录 + 真实 `recordEventAndUpdateProfile` / `rebuildLearnerProjection` 补测：

- A19F：`active → repairing → active`，有效证据为 `unknown`；
- A20-F1–F4：业务字段在重建前后完全一致（含人工 `resolved` 保护）；
- A20-F5：无账本来源的 `origin:"derived"` 掌握度会被重建重写为基线 0.05 + 重放增益。

详见 `docs/e5/E5.2-A-Final/correction-rebuild-validation.md`。

---

## 4. G0–G5：正式 B2 与 L1 证据路径对照

| 组 | 路径 | result | 关联 | 证据 kind/hint/conf | M1 状态 | 知识标签 | 推荐 |
|---|---|---|---|---|---|---|---|
| G0 | 正式 B2 | correct | 无 | application/0/0.8 | `active` | `misconception` | `learn` / `active_misconception` |
| G1 | L1 入口 | correct | M1 | application/0/0.9 | `repairing` | `fragile` | `practice` / `fragile_evidence` |
| G2 | 正式 B2 | partial | 无 | application/0/0.8 | `active` | `misconception` | `learn` / `active_misconception` |
| G3 | L1 入口 | partial | M1 | application/0/0.9 | `active` | `misconception` | `learn` / `active_misconception` |
| G4 | L1 入口 | incorrect | M1 | application/0/0.9 | `active` | `misconception` | `learn` / `active_misconception` |
| G5 | L1 入口 | correct | M1 | application/2/0.9 | `active` | `misconception` | `learn` / `active_misconception` |

### 4.1 G1 − G0

```text
误区：active → repairing
知识标签：misconception → fragile
推荐：learn/active_misconception → practice/fragile_evidence
```

这是本轮最重要的实测差异：**关联确实改变了状态，但现有推荐把 `repairing` 当成“没有活跃误区”，直接转入普通脆弱证据练习，不再安排针对该误区的修复验证。**

### 4.2 其他比较

| 比较 | 结论 |
|---|---|
| G3 − G2 | 都保持 `active`；关联 partial 不会推进修复 |
| G4 − G1 | 错误证据把 repairing 拉回 active（与 A16 一致） |
| G5 − G1 | 低质量正确（hint 2）不解除阻塞；门槛有效 |

### 4.3 正式 B2 的 confidence

`buildEvidenceFromAssessment` 固定 `evaluator="rubric"`、`evaluator_confidence=RUBRIC_EVALUATION_CONFIDENCE`（实测 0.8）。即使补上 `misconception_id`，质量门槛也满足；当前不满足的唯一原因是**没有字段**。

---

## 5. R01–R08：推荐与误区状态一致性

| 编号 | 误区组合 | 知识标签 | 推荐 |
|---|---|---|---|
| R01 | M1 active | `misconception` | `learn` / `active_misconception` |
| R02 | M1 repairing | `fragile` | `practice` / `fragile_evidence` |
| R03 | M1 resolved | `fragile` | `practice` / `fragile_evidence` |
| R04 | M1 stale | `fragile` | `practice` / `fragile_evidence` |
| R05 | M1 repairing + M2 active | `misconception` | `learn` / `active_misconception` |
| R06 | M1 resolved + M2 active | `misconception` | `learn` / `active_misconception` |
| R07 | repairing → incorrect | `misconception` | `learn` / `active_misconception` |
| R08 | 无误区，learning | `learning` | `diagnose` / `learning_needs_diagnosis` |

**回答研究问题**：**存在**「误区处于 repairing，但推荐已不再安排针对该误区的验证」的情况（R02）。它不是“无推荐”，而是降级为普通 `fragile_evidence` 练习；R03/R04 同样。

R05/R06 说明：只要同一知识点还有任一 `active` 误区，误区专项推荐仍在；缺口只发生在“全部进入 repairing/resolved/stale”时。

---

## 6. 实验限制

1. 实验调用纯函数，不起真实服务；正式 B2 用 adapter 构造事件，未走 HTTP/评分模型。**本组实验属于“适配器 + 状态机制”层级，不是 B2 业务闭环验证。**
2. 评分结果由夹具控制，不代表真实 rubric 对误区的判断能力。
3. ~~A19 correction 未重新构造~~ → E5.2-A-Final 已补测（A19F/A20-F1–F5）。
4. `recognized`/`manual_override` 等 kind 未逐一覆盖；`isRetrieval` 的边界由源码确认。
5. 未修改生产代码；所有结果可在 `audit-run-original.txt` 的 `E52A {...}` 行复现。
6. 原 G0/G1 的评价者置信度不同（0.9 vs 0.8，B2 adapter 常量 `RUBRIC_EVALUATION_CONFIDENCE = 0.8`），属于控制变量不足；E5.2-A-Final 的 G0C/G1C 已用同一事件、仅改 `misconception_id` 重做，结论不变。
7. **本组未覆盖误区 ID 冲突**；E5.2-A-Final ID01–ID08 已复现跨知识点/跨课程合并。
