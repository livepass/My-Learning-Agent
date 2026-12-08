# 信息传递与模块连接设计（T08）

本文件按规范 §11.1 的目标链路，逐段说明信息从哪来、经过哪个模块、在哪一步丢失、B2 要补哪条边。每条边都按 §11.6 的九个字段记录，并标注“现状”与“B2 建议”的区别——现状是代码事实，B2 建议尚未实现。

基线：`4c21b7e`。所有模块名都是真实路径，所有字段都有出处。

---

## 0. 目标链路与现状

```text
① 权威误区目标（B1 已实现）
      LearningQuestion.repair_target ← question-service.ts:469
        ↓
② 诊断要求构建（B2 新增）
      当前：不存在。生成 Prompt 只有一句 verification_goal 字符串（question-service.ts:345）
        ↓
③ 针对性题目生成（B1 已实现，但只把误区当写作提示）
      buildQuestionPrompt 的 <<<MISCONCEPTION 块（question-generator.ts）
        ↓
④ 题目与诊断计划校验（B2 新增）
      当前：只有题目结构校验（parseGeneratedQuestion），无计划
        ↓
⑤ 冻结正式题目（已实现）
      commitQuestion（record-store.ts:856），question_version 不可变
        ↓
⑥ 学习者作答（已实现）
      commitAttempt（record-store.ts:1008），answer 逐字冻结
        ↓
⑦ 冻结作答及提示快照（部分实现）
      captureHintSnapshot（contracts.ts:68），但生产无 exposure 写入者
        ↓
⑧ 普通评分 + 专项诊断（普通评分已实现，诊断缺失）
      buildScoringPrompt（scoring.ts:68）不含 repair_target（E04 证明）
        ↓
⑨ 结构化诊断校验（B2 新增）
      当前：闭合 schema 只允许 result/feedback/unknown_reason/criteria（scoring.ts:116），E05 三形态全 422
        ↓
⑩ 持久化诊断结果（B2 新增）
      当前：ValidatedLearningAssessment 无诊断字段（types.ts:425-436）
        ↓
⑪ 预留 B3 证据资格接口（B2 只留接口）
      当前：证据适配器永不写 misconception_id（evidence-adapter.ts:31 要求 6）
```

**一句话现状：信息在 ⑤ 之后、⑧ 之前丢失。** 题目知道自己在验证哪条误区，评分不知道。

---

## 1. 出题阶段

### 边 E1：L1 画像 → 权威误区目标

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `learning/repair-target.ts` 的 `resolveRepairTarget`（`:98`），由 `deps.validateRequest` 在 `question-service.ts:206-215` 调用 |
| 目标模块 | `question-service.ts` 的 `repairTarget` 局部变量 |
| 输入信息 | 会话的 `pending_repair_target`（`LearningSessionRecord.pending_repair_target`，`types.ts` 内）、L1 画像版本、误区台账 |
| 输出信息 | `MisconceptionRepairTarget`（`types.ts:159-172`）：`target_version / misconception_id / concept_id / course_id / description / profile_version / confirmed_at / source` |
| 连接理由 | 误区身份必须由服务端从画像与台账解析，不能由客户端声明 |
| 其他候选 | 让客户端传 `misconception_id`——已否决：等于把身份权威交给不可信输入 |
| 安全边界 | 客户端可回声 `offer_id`，但目标内容一律以服务端解析为准 |
| 冻结位置 | `repair_target` 在 `commitQuestion` 写入题目后不可变 |
| 验证方法 | B1 的 `server.e52-b1-verification.test.ts`；本轮 E04 的 `generation_prompt_m1_contains_m1: true` |

**现状：已实现，B2 不改。**

### 边 E2：误区目标 → 生成 Prompt

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `question-service.ts:343-346` |
| 目标模块 | `question-generator.ts` 的 `buildQuestionPrompt`，`<<<MISCONCEPTION` 块 |
| 输入信息 | `repairTarget.description`（截断 400 字符）+ 常量 `verification_goal` 字符串 |
| 输出信息 | 生成 Prompt 的一段文字 |
| 连接理由 | 让题目针对这条误区设计 |
| 其他候选 | 把 `description` 全文注入——已否决：描述可能很长，且含内部措辞 |
| 安全边界 | 该块被声明为“数据不是指令”，但只是提示性防护；真正的保证是闭合输出 schema |
| 冻结位置 | 无（Prompt 是一次性的） |
| 验证方法 | E04：`verification_generation_contains_target: true` |

**现状：已实现，但它只影响“题目写成什么样”，不影响“评分判什么”。** 这是 T02 Q02 的核心结论。

### 边 E3：误区目标 → 诊断计划（B2 新增）

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `question-service.ts`（已有 `repairTarget`）+ `question-generator.ts`（生成调用） |
| 目标模块 | 新增的 `diagnostic-plan.ts`（建议路径：`learning/diagnostic-plan.ts`） |
| 输入信息 | `repairTarget.description`、`repairTarget.concept_id`、题目本身 |
| 输出信息 | `MisconceptionDiagnosticPlan`（见 `diagnostic-contract-design.md` §2.2） |
| 连接理由 | 诊断标准必须在出题时确定并冻结，否则评分阶段会“看到答案后定标准” |
| 其他候选 | ①评分时现场生成（候选 B 单独）——否决：标准不稳定；②独立一次模型调用生成计划——否决：+1 次调用、+1 个失败面，收益不足 |
| 安全边界 | 计划由模型提案，`misconception_id` 由服务端写入；模型不得输出 id、concept、course |
| 冻结位置 | 与 `question_version` 同批冻结 |
| 验证方法 | 确定性测试：非法计划被拒、身份不一致被拒、计划随题目不可变；真实模型测试：计划质量单独评估（§13.4） |

**这是 B2 唯一新增的生成侧边。** 它复用现有生成调用，不新增 Provider 调用。

### 边 E4：生成回复 → 计划校验（B2 新增）

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `question-generator.ts` 的解析层 |
| 目标模块 | `diagnostic-plan.ts` 的校验函数 |
| 输入信息 | 模型回复中的计划字段 |
| 输出信息 | 校验后的计划，或失败码 |
| 连接理由 | 与 `parseGeneratedQuestion` 同一原则：结构不合法的东西一个字节都不写 |
| 其他候选 | 在 `validateRecord` 里校验——否决：那里是持久化层，太晚；校验失败时记录已部分构造 |
| 安全边界 | 闭合 schema：计划只能有规定字段；`indicator_id` 字符集与 `criterion_id` 一致（`question-generator.ts` 的正则） |
| 冻结位置 | 校验通过后即成为待冻结值 |
| 验证方法 | 单测覆盖：指标数为 0、id 重复、`required_evidence` 引用不存在的 id、`misconception_id` 与目标不符 |

### 边 E5：题目 + 计划 → 冻结记录

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `question-service.ts` → `record-store.ts` 的 `commitQuestion`（`:856`） |
| 目标模块 | `LearningQuestion`（`types.ts:279`） |
| 输入信息 | `GeneratedQuestion` + `repairTarget` + 计划 |
| 输出信息 | 持久化的 `LearningQuestion`，含 `repair_target` 与（B2 后）`diagnostic_plan` |
| 连接理由 | 已发布题目版本不可变（`types.ts` 注释“Published question versions are immutable”） |
| 其他候选 | 计划单独存一张表——否决：会引入第二写入路径，违反单一写入者原则 |
| 安全边界 | `repair_target` 与计划都不来自 `generated`，而来自服务端解析与校验结果 |
| 冻结位置 | `commitQuestion` 内 |
| 验证方法 | `record-store` 现有测试 + B2 新增“计划不可变”测试 |

**注意一个已实现的细节**：`question-service.ts:355-368` 在模型调用之后**重新校验目标**（`deps.revalidateRepairTarget`），因为模型调用可能耗时数秒。计划必须随同一次重校验一起冻结，否则会出现“题目针对旧目标、计划针对新目标”。

---

## 2. 评分阶段

### 边 E6：已保存 attempt → 权威题目快照

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `answer-service.ts` 的 `evaluateAttempt`（`questionFor(existing, attempt.question_id, attempt.question_version)`，`:288`） |
| 目标模块 | 评分 Prompt 构建 |
| 输入信息 | `LearningSessionRecord.questions[]` |
| 输出信息 | `LearningQuestion`（含 `repair_target` 与计划） |
| 连接理由 | 评分必须用题目**冻结时的**版本，不能用当前最新题目 |
| 其他候选 | 用 `checkpoint.question` 引用——不够：checkpoint 只有 `question_id/version`，题目本体在 `questions[]` |
| 安全边界 | 题目来自服务端记录，不是请求体 |
| 冻结位置 | `questions[]` 中的该版本 |
| 验证方法 | `answer-service.test.ts` 已有“题目已不在记录中 → 409”的覆盖 |

**现状：已实现，且 B2 需要的两个新字段就在这个快照里。** 这是 B2 能做成“零新增读取路径”的关键：`repair_target` 与计划都已随题目冻结，评分只需从已有快照读。

### 边 E7：题目快照 + 提示快照 + 作答 → 评分 Prompt

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `scoring.ts` 的 `buildScoringPrompt`（`:68`），调用点 `answer-service.ts:314` |
| 目标模块 | Provider |
| 输入信息 | `question`（prompt/kind/rubric/reference_answer）+ `answer`；`attempt.hints` **目前不进入 Prompt** |
| 输出信息 | 四段 fenced Prompt |
| 连接理由 | 现有评分只判“答得好不好” |
| 其他候选 | 把提示也注入评分 Prompt 让模型自行打折——否决：把资格判断交给模型，且现有证据层已在服务端做映射（`evidence-adapter.ts:58-68`），两条路径会冲突 |
| 安全边界 | 学习者作答被 fenced；参考答案在 Prompt 内但不出现在公开响应（`sessions.ts` 的公开投影注释） |
| 冻结位置 | 无 |
| 验证方法 | E04：`scoring_prompts_identical: true`，长度 `[928, 928]`，`target_section: false` |

### 边 E8：题目快照 → 评分 Prompt 的诊断分区（B2 新增）

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `scoring.ts`（新增分区）+ `question.repair_target` / `question.diagnostic_plan` |
| 目标模块 | Provider |
| 输入信息 | 计划中的指标列表（id + description + side）、必需证据 id |
| 输出信息 | 新增 `<<<DIAGNOSTIC_PLAN` 分区（名称待定） |
| 连接理由 | 模型必须知道“要判断哪些可观察表现”，否则只能自由发挥（E05 的失败形态） |
| 其他候选 | 只注入 `repair_target.description`——否决：无法逐指标判定，`not_observed` 无处安放 |
| 安全边界 | 计划是服务端冻结数据，不是学习者输入；学习者作答仍单独 fenced |
| 冻结位置 | 来自冻结计划，Prompt 本身不冻结但可复现（同一 attempt + 同一题目版本 → 同一 Prompt） |
| 验证方法 | 确定性测试：有计划的验证题 Prompt 含计划；普通题 Prompt 逐字节不变（与 E04 同法） |

**关键约束：普通题的评分 Prompt 必须逐字节不变。** 这是“对普通练习零影响”的可验证形式，应写成断言，而不是承诺。

### 边 E9：Provider 回复 → 双通道解析（B2 新增）

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `scoring.ts` 的 `parseAssessmentCandidate`（`:112`） |
| 目标模块 | 普通评分校验 + 诊断校验 |
| 输入信息 | 模型原始文本 |
| 输出信息 | `{result, feedback, unknown_reason?, criteria[]}` + `{verdict?, judgments[]}` |
| 连接理由 | 一个回复承载两个独立结果，避免第二次调用 |
| 其他候选 | 两次调用（一次评分一次诊断）——否决：+1 调用、+1 延迟、两次判断可能基于不同理解 |
| 安全边界 | 两个子对象各自闭合；顶层仍拒绝未知键 |
| 冻结位置 | 无 |
| 验证方法 | 单测：缺诊断键、多诊断键、诊断键出现在普通题回复中，全部拒绝 |

**这是“同一次调用”的具体含义**：不是让模型写一段话里既有分数又有诊断，而是让回复的 JSON 多一个受严格校验的子对象。

### 边 E10：模型判定 → 服务端重算（B2 新增）

| 字段 | 内容 |
| --- | --- |
| 来源模块 | 新增的 `diagnostic-validate.ts`（建议） |
| 目标模块 | `MisconceptionDiagnosis` |
| 输入信息 | `judgments[]` + 计划 + `attempt.answer` |
| 输出信息 | `verdict` + 校验后的 `judgments[]` |
| 连接理由 | 与 `contracts.ts:118-129` 重算 `result`/`score` 同构：模型只给观察，结论由服务端推导 |
| 其他候选 | 信任模型给的 `verdict`——否决：模型可能给出与 judgments 矛盾的结论，且无法审计 |
| 安全边界 | 引文子串校验；`indicator_id` 必须来自计划；`not_observed` 不得带引文 |
| 冻结位置 | 无 |
| 验证方法 | 单测覆盖 `diagnostic-contract-design.md` §4 的十种组合；引文不匹配 → 降级并计数 |

---

## 3. 持久化阶段

### 边 E11：校验后诊断 → `ValidatedLearningAssessment`

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `answer-service.ts`（`:352-370` 的 `validateAssessmentCandidate` 调用点） |
| 目标模块 | `memory/learner/types.ts` 的 `ValidatedLearningAssessment`（`:425-436`） |
| 输入信息 | 评分校验结果 + 诊断校验结果 |
| 输出信息 | 扩展后的 assessment：新增可选 `diagnosis?: MisconceptionDiagnosis` |
| 连接理由 | 诊断必须与这次评分同批写入，否则会出现“评了没诊断”或“诊断了没评分”的半状态 |
| 其他候选 | 独立 `diagnoses[]` 数组——否决：会引入第二写入者与第二幂等键 |
| 安全边界 | `diagnosis` 只由服务端写入；请求体不接受它 |
| 冻结位置 | 随 `completeEvaluation` 写入 `attempt.progress` |
| 验证方法 | `record-store` 的 `validateRecord` 增加结构检查；现有 `answer-service.test.ts:347` 的 progress 覆盖需扩展 |

**必须承认的现有局限**：`completeEvaluation` 直接覆盖 `attempt.progress`（`record-store.ts:1139`），所以**没有评分历史**，只有 `evaluation_attempts` 计数。诊断若只存在 progress 里，重评就会覆盖首次诊断。

### 边 E12：诊断 → 重评版本保留（B2 需明确）

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `answer-service.ts` 的重评路径 |
| 目标模块 | 记录 |
| 输入信息 | 新的诊断结果 |
| 输出信息 | 建议：`attempt.diagnoses: MisconceptionDiagnosis[]`（按 `assessed_at` 追加），或至少保留首次 |
| 连接理由 | 规范 §11.4 要求“如何保留原始诊断及重评版本” |
| 其他候选 | 不保留——否决：会让“同一作答两次评分得到不同诊断”无法复核 |
| 安全边界 | 追加而非覆盖；只由 `completeEvaluation` 写 |
| 冻结位置 | 已写入的诊断不可修改 |
| 验证方法 | 单测：重评后首次诊断仍在 |

这一条**改变持久化形状**，因此必须在实现评审时单独确认，不能顺手加。

### 边 E13：诊断 → 公开响应

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `server/routes/sessions.ts` 的评估响应投影（`:1446-1460`） |
| 目标模块 | `web/src/api/learning.ts` 的 `PublicAssessment`（`:262`） |
| 输入信息 | `assessment.diagnosis` |
| 输出信息 | 新增公开字段：`diagnosis?: { verdict, learner_summary }` |
| 连接理由 | 学习者需要看到诊断，但不需要看到指标 id、引文或内部枚举 |
| 其他候选 | 只给 verdict 不给 summary——否决：枚举值对学习者无意义 |
| 安全边界 | **不暴露**：`indicator_id`、`judgments[]`、`answer_evidence`、计划本体、`misconception_id` |
| 冻结位置 | 无 |
| 验证方法 | 路由测试：公开响应不含内部字段（与现有“不含 rubric 权重/参考答案”同法） |

### 边 E14：诊断 → B3 接口（本轮只定义形状）

| 字段 | 内容 |
| --- | --- |
| 来源模块 | `memory/learner/evidence-adapter.ts` |
| 目标模块 | B3（未来） |
| 输入信息 | `MisconceptionDiagnosis` + `LearningHintSnapshot` + `attempt` 元数据 |
| 输出信息 | **本轮不产出任何东西**；只预留“诊断结果可供资格层读取”的位置 |
| 连接理由 | 规范 §11.5 要求 B2 产出结构化诊断，B3 做资格审查 |
| 其他候选 | B2 直接写 `misconception_id` 进证据——**禁止**：越过 B3 |
| 安全边界 | `buildEvidenceFromAssessment` 本轮不改；`misconception_id` 仍不写 |
| 冻结位置 | — |
| 验证方法 | 代码断言：本轮 `evidence-adapter.ts` 零改动（`git diff` 证明） |

---

## 4. 评分阶段必须回答的七个问题（规范 §11.3）

| 问题 | 答案 |
| --- | --- |
| 如何从已保存的 attempt 获取权威题目快照 | `questionFor(existing, attempt.question_id, attempt.question_version)`，`answer-service.ts:288`；已实现 |
| 如何读取题目冻结的专项诊断标准 | 从同一 `LearningQuestion` 读 `diagnostic_plan`；B2 新增字段，读取路径不变 |
| 如何读取提示曝光及回答原文 | `attempt.hints` 与 `attempt.answer`；已冻结。但提示在生产恒为空（无 exposure 写入者） |
| 普通评分和专项诊断是否使用同一次 Provider 调用 | **是**。理由：避免两次判断基于不同理解；代价是回复变大、失败面变大 |
| 哪些结果可以由模型判断 | 每条 indicator 的 `supported/contradicted/not_observed` 与引文 |
| 哪些结果必须由服务端推导或校验 | `verdict`（由 judgments 重算）、引文子串、id 越界、`not_observed` 带引文、身份一致性 |
| 模型给出矛盾评价时如何处理 | 服务端按 §4 规则重算并比对；不一致 → 整个诊断作废（普通评分仍可用，因为两者独立），记 `diagnosis_inconsistent` |
| 评分失败及重新评分如何保持目标一致 | 题目版本不变 → 计划不变；重评读同一计划；诊断结果追加而非覆盖（E12） |

---

## 5. 三个“必须显式拒绝”的连接方式

设计里最容易被顺手实现、但会破坏边界的三种做法，单独列出：

1. **评分模型直接写 `misconception_id`。** 拒绝。身份只能来自 `question.repair_target`，由服务端写入诊断对象。否则一条模型输出就能指向任意误区。
2. **诊断结果直接驱动 `applyEvidenceToLinkedMisconception`。** 拒绝。本轮不改 `evidence-adapter.ts`，证据仍不带 id（E14）。
3. **把诊断折进 `score`。** 拒绝。两者独立字段、独立校验；E05 已证明一旦混合就无法拆开。

---

## 6. 与规范 §11.1 链路的对照

| 规范环节 | 现状 | B2 动作 |
| --- | --- | --- |
| 权威误区目标 | 已实现（B1） | 不改 |
| 诊断要求构建 | **缺失** | 新增 E3/E4 |
| 针对性题目生成 | 已实现，但误区只是写作提示 | 不变（题目生成指令不改） |
| 题目与诊断计划校验 | 只有题目校验 | 新增计划校验 |
| 冻结正式题目 | 已实现 | 扩展为“题目 + 计划” |
| 学习者作答 | 已实现 | 不改 |
| 冻结作答及提示快照 | 快照逻辑已实现，曝光写入缺失 | 不改（缺陷已在 `existing-evidence-boundary.md` 记录） |
| 普通评分 + 专项诊断 | 只有普通评分 | 新增诊断分区与解析 |
| 结构化诊断校验 | **缺失** | 新增 E10 |
| 持久化诊断结果 | **缺失** | 新增 E11/E12 |
| 预留 B3 证据资格接口 | 无接口 | 只定义形状，不接线 |
