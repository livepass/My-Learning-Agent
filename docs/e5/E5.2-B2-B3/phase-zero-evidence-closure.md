# 阶段零：B2-B2 剩余证据收口

不调用真实模型。原始数据：`assets/phase-zero/`。上一轮 B2-B2 证据未覆盖、未删除。

## 1. M03 / M05 / M06 语义修正

| 样例 | 原问题 | 本轮作答（节选） | 为什么现在语义一致 |
|---|---|---|---|
| M03 | 作答已体现某条正确指标却被标未观察 | 「赋值会让两个变量指向同一个列表，但修改其中一个是否会影响另一个，我还不确定。」 | 学习者自己说「还不确定」，所以 `c_effect` 确实未观察；只有 `g_alias` 成立 |
| M05 | 正确侧引文不在作答里 | 「赋值让两个变量指向同一个列表，修改 b 会影响 a。但我同时认为赋值会创建一个独立的新列表，修改 b 不会影响 a。」 | 两种矛盾认知都是学习者自己的断言（「但我同时认为」），不是引用教师或自我纠正 |
| M06 | 正确表述被标成支持误区 | 「赋值让两个名字指向同一个列表，修改其中一个会影响另一个。不过我认为赋值时仍然会复制出一个新的列表对象。」 | 反向证据是真实断言，`m_independent` 未观察，关键组只满足一半 |
| M08 | 有意制造模型语义误判 | 保留 | 能力边界测试（D17-2），明确标注 |

全部 8 例的引文经脚本逐条检查为当前作答的真实子串（`semantic-fixtures/M01-M08.json`
的 `observations` 与 `answer` 对照）。结果 8/8 与预期一致。

## 2. 双轨组合的教学语义

上一轮七组只证明工程独立性（同一份回复可以同时产生普通分与诊断）。本轮重新设计：

| 组合 | 题目族 | 作答要点 | 普通 rubric | 结果 |
|---|---|---|---|---|
| correct + misconception_present | 只考输出 | 输出对，但断言「赋值会复制、互不影响」 | 只判输出 | correct + misconception_present |
| correct + insufficient_evidence | 只考输出 | 只写输出，没有任何认知表述 | 只判输出 | correct + insufficient_evidence |
| partial + correct_understanding | 考输出+原因+验证 | 原因正确，漏验证方法 | 三项权重 | partial + correct_understanding |
| partial + partial_understanding | 考输出+原因+验证 | 只说别名关系 | 三项权重 | partial + partial_understanding |
| incorrect + misconception_present | 只考输出 | 输出错且错因是目标误区 | 只判输出 | incorrect + misconception_present |
| incorrect + insufficient_evidence | 只考输出 | 输出错，错因与赋值语义无关 | 只判输出 | incorrect + insufficient_evidence |
| correct + correct_understanding | 考输出+原因+验证 | 三项齐全 | 三项权重 | correct + correct_understanding |

`assets/phase-zero/dual-track/combinations.json` 的 `rationale` 字段逐条记录为什么这个
普通结果成立。普通分由 `validateAssessmentCandidate` 从 criteria 重算，不是脚本写死。

原有七组结构独立性测试保留在 B2-B2 证据中，未被当作教学语义实验。

## 3. 真实权威误区隔离

`assets/phase-zero/authority-isolation.json`。同一知识点（`concept_assign`）下两条
真实误区，经真实 L1 写入路径（`mutateProfile` + `recordEventAndUpdateProfile`）创建：

| 目标 | 描述 |
|---|---|
| M1 | 认为赋值会自动复制对象 |
| M2 | 认为浅拷贝会递归复制所有嵌套对象 |

两者概念相同、描述不同，可通过不同证据区分（是否共享外层对象 vs 是否递归内层），
适合归属于同一知识点。

每条都走完：画像 → 教学轮次 → 邀请 → 接受 → 生成验证题 → 冻结计划 → 作答 →
评分 → finalize。**没有替换 `validateRequest`**：目标由服务端从画像和账本解析。

身份链（两个目标各自）：

```
profile.misconception_id
  == teaching_offer.misconception_id
  == pending_repair_target.misconception_id
  == repair_target.misconception_id
  == diagnostic_plan.misconception_id
  == assessment.diagnosis.misconception_id
```

两组 `identity` 对象内六个值完全相同（`Set(...).size === 1`）。原始记录：
`authority-chain-1.json`、`authority-chain-2.json`。

## 4. 四种状态的画像身份

`authority-isolation.json` 的 `four_verdicts`：四种诊断结论分别以 M1 为目标，
`diagnosis.misconception_id == profile_misconception_id`，状态 `active → active`，
证据无 `misconception_id`，`kind` 为 `application`，stage 为 `completed`。

## 5. 门禁

| 门禁 | 结论 | 证据 |
|---|---|---|
| P0-01 M03/M05/M06 语义修正 | PASS | `semantic-fixtures/M01-M08.json` 8/8，引文全为子串 |
| P0-02 双轨组合有合理 rubric 与作答 | PASS | `dual-track/combinations.json` 7/7，含 rationale |
| P0-03 两个真实权威误区隔离 | PASS | `authority-isolation.json` 两条链，身份链全等 |
| P0-04 四状态与真实画像目标一致 | PASS | `four_verdicts` 四条，身份一致 |
| P0-05 B3 隔离保持 | PASS | 证据无 `misconception_id`，状态未推进 |
| P0-06 冻结生产机制无非预期变化 | PASS | 生产代码零改动（`assets/git/baseline.txt`） |
