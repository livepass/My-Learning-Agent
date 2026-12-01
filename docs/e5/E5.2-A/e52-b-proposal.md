# E5.2-B 最小实施方案建议

依据：`source-audit.md`、`controlled-experiments.md`、`gap-analysis.md`
性质：设计候选；本轮不实施。

---

## 1. 下一阶段目标

让一次“针对某条误区的验证练习”成为可证明的闭环：

```text
推荐/教学选定 misconception_id
    → 题目冻结该目标
    → 评分按该误区的判据评估
    → 正式证据携带已验证的 misconception_id
    → 现有状态引擎推进 active/repairing
    → 推荐继续安排修复验证（而不是降级为普通练习）
```

不在本轮定义自动 `resolved` 的阈值与时间间隔。

---

## 2. 三种方案比较

| 维度 | 方案一：仅打通关联 | 方案二：关联 + 题目针对性（推荐） | 方案三：完整生命周期 |
|---|---|---|---|
| 实际解决的问题 | 证据能带 ID，但题目仍可能不针对误区 | 题目、评分、证据都围绕同一误区；repairing 仍有后续验证 | 追加 resolved/stale、延迟复验、重新激活 |
| 已有机制复用 | `applyEvidence` / `buildEvidenceFromAssessment` | 复用上述 + 现有生成器/rubric/recommendation | 再增加调度与生命周期 |
| 需要修改模块 | request、question、adapter | 上述 + generator prompt、rubric、recommendation、前端 Offer | 上述 + 调度器/状态机 |
| 数据结构影响 | 题目/请求/证据各加一个字段 | 再加 `generation.target` 与 rubric 判据 | 再加生命周期时间字段 |
| 历史兼容风险 | 低（可选字段） | 中（提示/评分变化，旧题仍可读） | 高（状态语义变化） |
| 证据可靠性 | 中（ID 可信，但题目可能不对症） | 高（题目+评分+证据同一目标） | 高（但阈值缺产品定义） |
| 实现复杂度 | 低 | 中 | 高 |
| 推荐优先级 | 不足 | **最高** | 后续 |

---

## 3. 推荐：方案二（含 repairing 推荐修正）

理由：

1. 只做方案一，G1 会得到 `repairing`，但推荐仍转 `fragile_evidence`（R02），闭环断在“修复后继续验证”;
2. 方案三的 `resolved` 需要证据数量/延迟/迁移等产品阈值，当前无定义，强行实现会变成拍脑袋规则；
3. 方案二的每一步都能复用现有模块，不新建引擎。

### 3.1 最小修改范围

| 模块 | 修改 | 复用 |
|---|---|---|
| `learning/question-request.ts` | 请求增加可选 `misconception_id`，严格解析 | 现有 `objectOf` / `bad` |
| `server/routes/sessions.ts` | 校验 ID 存在、`concept_id` 匹配、状态允许（active/repairing）；把已验证 ID 传入 service | 现有 `validateRequest` |
| `learning/question-service.ts` | 题目冻结 `misconception_id` 与目标描述；生成提示注入误区；证据适配器复制 | `LearningQuestion.generation` |
| `learning/question-generator.ts` | 提示增加“学习者当前误区 + 修复验证要求”；rubric 增加“是否仍表现该误区”的判据（结构化 criterion） | 现有 rubric 输出 |
| `learning/evidence-adapter.ts` | 从题目复制已验证 `misconception_id` 到证据 | 唯一构造点 |
| `learning/recommendations.ts` | `repairing` 的知识点仍产生修复验证推荐（新增 reason 或复用现有 action，需产品文案） | 现有 candidate 排序 |
| `web`（LearnPage/PracticePage） | `VerificationOffer` 携带目标 `misconception_id`；确认页展示“验证哪条误区” | 现有 Offer/URL |

**不修改**：`applyEvidenceToLinkedMisconception` 的 active/repairing 规则、证据权重、掌握度、B2 状态机、复习资格、课程生命周期。

### 3.2 数据契约（建议）

```ts
// 请求
QuestionGenerationRequest.misconception_id?: string;

// 题目（冻结）
LearningQuestion.misconception_id?: string;
LearningQuestion.generation?.target?: {
    misconception_id: string;
    description: string;   // 生成时的描述快照，避免后续改述导致语义漂移
};

// 证据（已存在字段，正式路径开始填写）
LearningEvidence.misconception_id?: string;
```

### 3.3 身份与安全

1. 服务端只接受属于该 `concept_id` 的已存在误区；不存在 → 400/409；
2. `resolved/stale` 的误区默认不允许作为新验证目标（需重新诊断）；
3. 普通自主练习不携带该字段；
4. 题目一旦生成，目标 ID 冻结；评分/证据只复制题目上的 ID，不接受客户端二次声明；
5. 幂等重放返回原题，不重新校验目标状态；
6. 旧题无 ID 时行为与现在完全一致。

### 3.4 推荐语义

建议新增独立 reason（例如 `misconception_repairing`，action 为 `practice`），而不是把 `repairing` 当作 `active`：

- 知识状态标签仍可为 `fragile`（不谎称仍有活跃误区）；
- 推荐明确“继续修复验证”，不是普通脆弱练习；
- `resolved/stale` 不进入该推荐。

具体文案与 action 需产品确认；若不新增 reason，至少应让 `repairing` 的知识点仍能生成“验证练习”入口，而不是只给 `fragile_evidence`。

### 3.5 测试与验收

| 层级 | 内容 |
|---|---|
| 单元 | 扩展 A01–A20：ID 归属、状态门槛、幂等、人工保护 |
| 服务端 HTTP | 扩展 G0–G5：请求带/不带 ID、非法 ID、跨 concept、replay |
| 状态/推荐 | R02/R03/R04 的 repairing/resolved/stale 推荐规则 |
| 浏览器 | 教学 → 验证（显示目标误区）→ 评分 → 证据含 ID → 状态 repairing → 推荐仍安排验证 |
| 历史兼容 | 旧请求/旧题/旧证据无 ID 时全部保持现状 |

### 3.6 验收不变量

```text
题目目标误区 = 评分判据误区 = 证据 misconception_id = 画像中被推进的误区
```

一次正确作答仍不能自动 `resolved`；它最多推进到 `repairing`，并保留后续验证。

---

## 4. 未采用方案

| 方案 | 原因 |
|---|---|
| 仅方案一 | 题目可能不针对误区，证据关联仍缺语义 |
| 立即做方案三 | `resolved` 阈值、延迟复验、迁移数量均无产品定义 |
| 用 Agent `record_learning_evidence` 作为正式通道 | 无服务端归属校验，非真实评分证据 |
| 新建误区状态引擎 | 现有 active/repairing 与人工保护已足够 |
| 修改推荐优先级算法 | 只需为 `repairing` 补语义，不改排序规则 |
| 按描述哈希做跨会话误区归并 | 改述会漂移；需独立产品设计 |

---

## 5. E5.2-B 停止边界

完成上述最小范围后停止，不实现：

- 自动 `resolved`；
- 长期复习调度；
- 误区语义归并/同义词模型；
- 新的掌握度或证据权重；
- 误区自动识别算法升级。
