# E5.2-B0-Closure：统一可信误区目标解析契约

本文件定义「一个误区能不能成为某个业务场景的目标」的唯一权威判定。
实现位于 `apps/learning-agent/src/memory/learner/misconception-identity.ts`。

---

## 1. 两种解析，不要混用

| | 普通历史读取 | 权威目标解析 |
| --- | --- | --- |
| 入口 | `resolveMisconceptionById()` / `resolveMisconceptionByDescription()` | `resolveTrustedMisconceptionTarget()` / `assertTrustedMisconceptionTarget()` |
| 回答的问题 | 「画像里有没有这条记录，它属于哪个知识点」 | 「这条记录能否作为本场景的误区目标」 |
| 检查内容 | 存在性、ID 冲突、知识点归属、v2 ID 与内容一致 | 上述全部 + 同描述歧义 + 未归类 + 课程归属 + 历史来源 |
| 结果 | `resolved` / `not_found` / `ambiguous` / `legacy_conflict` / `ownership_mismatch` / `identity_conflict` | 见第 3 节 |
| 用途 | 展示、诊断、编辑、重建 | 证据关联、B1 教学、B3 正式证据 |

普通历史读取**不会**被收紧：歧义记录仍然可读、可诊断、可由人工管理。
权威解析**不会**用 `resolved` 这类模糊结果同时表示「找到了」「身份安全」「来源可信」「具备正式资格」。

## 2. 权威入口

```ts
resolveTrustedMisconceptionTarget(
  profile: LearnerProfile,
  request: {
    misconception_id: string;
    concept_id: string;
    course_id?: string;
    provenance_policy: "require_trusted" | "allow_unknown";
    events?: readonly LearningEvent[];
  },
): TrustedMisconceptionTargetResult

assertTrustedMisconceptionTarget(profile, request): TrustedMisconceptionTargetResult  // 不满足策略即抛错
```

返回：

```ts
interface TrustedMisconceptionTargetResult {
  status: TrustedMisconceptionTargetStatus;   // 见第 3 节
  misconception?: Misconception;              // 解析到的记录（not_found 时缺省）
  competitors: Misconception[];               // 同知识点、同规范化描述的其他记录
  course: { verdict: "matched" | "mismatch" | "unverified" | "not_asserted"; course_id?: string };
  provenance?: MisconceptionProvenance;       // 逐条引用分类（证明/声明/冲突）
  detail: string;                             // 面向日志的原因，不含用户文本
}
```

`profile` 必须是学习者画像的权威快照，`events` 必须是同一账本的记录；
不要在调用方拼接、过滤或重新排序账本。

## 3. 状态与判定顺序

判定顺序固定，先命中先返回，`status` 只表达「第一个不成立的条件」：

| # | status | 含义 | 拒绝证据写入 |
| --- | --- | --- | --- |
| 1 | `not_found` | 目标 ID 不存在，或请求缺少 ID | 是 |
| 2 | `ambiguous` | 同一 ID 对应多条记录 | 是 |
| 3 | `ownership_mismatch` | 目标不属于请求的知识点（含请求未给出知识点） | 是 |
| 4 | `identity_conflict` | v2 ID 与其知识点/描述不一致 | 是 |
| 5 | `ambiguous` | 同知识点、同规范化描述下存在其他目标（T05/T06） | 是 |
| 6 | `unclassified` | 目标属于未归类知识点（`general`） | 是 |
| 7 | `course_mismatch` | 知识点已归属课程，且与请求课程不同 | 是 |
| 8 | `context_missing` | `require_trusted` 下缺课程上下文或缺账本 | 是 |
| 9 | `provenance_conflict` | 存在可证明的跨知识点/跨目标引用 | 是 |
| 10 | `provenance_unknown` | 来源无法核验（无来源、引用失踪、仅有声明） | 否（`allow_unknown`） |
| 11 | `course_unverified` | 知识点没有可验证的课程归属 | 否（`allow_unknown`） |
| 12 | `trusted` | 身份、归属、来源全部通过 | — |

`trusted` 是唯一表示「具备正式目标资格」的状态。
`provenance_unknown` 与 `course_unverified` 是两种不同的「不确定」：
前者说历史来源无法核验，后者说课程归属无法核验，两者都不得被调用方折叠成 `trusted`。

## 4. 来源可信策略

每条 `misconception.evidence_ids` 引用按下列规则分类（见 `MisconceptionProvenance.refs`）：

| 引用情况 | kind | 是否证明身份 |
| --- | --- | --- |
| 事件的知识点与目标不同 | `foreign` | 否，且直接 `provenance_conflict` |
| 事件明确关联了**其他**误区 | `foreign` | 否，且直接 `provenance_conflict` |
| 事件在目标知识点下命名了该描述，且是该记录的**首条引用**（记录由它创建） | `candidate` | 是 |
| 事件在目标知识点下命名了该描述，但不是首条引用 | `candidate` | 否（后续观察不追认身份） |
| 证据带服务端 attempt 溯源（`learning_attempt`）且关联该目标 | `evidence` | 是 |
| 证据关联该目标，但没有服务端 attempt 溯源（Agent 自行声明的关联） | `asserted` | 否 |
| 证据只是同知识点的普通学习证据（无误区关联） | `unverified` | 否 |
| 账本里不存在该 ID | `missing` | 否 |

判定：

- 任一 `foreign` → `provenance_conflict`（冲突优先，不被其他合法引用抵消）；
- 否则存在至少一条证明引用 → `trusted`；
- 否则 → `provenance_unknown`。

三条关键性质：

1. **同知识点普通证据不是关联**（R03/P03）。知识点相同只说明学生在学这个概念，不说明这条证据针对某个具体误区。
2. **来源未知的记录不能靠自身被允许写入的关联自证**（R06/P11）。`allow_unknown` 允许 Agent 继续记录关联，但该关联是 `asserted` 而非证明，重新评估仍为 `provenance_unknown`。
3. **结果来自有效证据视图**。`effective_result` / `corrected` 取自 `buildEffectiveEvidence()`，correction 改变学习结果但不改写历史归属（`concept_id` / `misconception_id` 由 correction 原样继承）。

## 5. 课程归属策略

课程归属来自学习者画像中该知识点的 `knowledge_states[].course_id`，它只由「首条课程绑定会话下的证据」写入（E4.1a），**不会**被追溯赋值。

| 情况 | verdict | `require_trusted` | `allow_unknown` |
| --- | --- | --- | --- |
| 请求课程 = 存储课程 | `matched` | 可 trusted | 可 trusted |
| 请求课程 ≠ 存储课程 | `mismatch` | `course_mismatch` | `course_mismatch` |
| 知识点没有 `course_id` | `unverified` | `course_unverified` | 允许写入，但结果为 `course_unverified` |
| 请求未给出课程 | `not_asserted` | `context_missing` | 允许写入，结果不是 `trusted` |

区分「首次归属」与「历史归属无法确认」：
解析器**无法**从数据上区分「这个知识点即将迎来首条证据」与「它的历史证据从未绑定课程」，
因此两种情况都返回 `course_unverified`，而不是用当前会话课程宣布它已经归属。

产品影响（明确记录）：由讲解期候选事件创建、其后没有任何课程绑定证据的知识点，
其误区目标可以继续被记录和关联，但**不能**获得 B1/B3 的正式资格，直到该知识点获得可验证的课程归属。
本轮不新增课程再归属机制：E4.1a 明确禁止追溯归属，新增机制属于课程系统改造，超出 B0 收尾范围。

## 6. 实际调用位置

| 位置 | 用法 |
| --- | --- |
| `memory/learner/learner-tools.ts`（`record_learning_evidence`） | 在 `recordEventAndUpdateProfile(..., { validate })` 的提交前校验中调用 `assertTrustedMisconceptionTarget`，课程取服务端解析的会话课程，`provenance_policy: "allow_unknown"` |
| `memory/learner/misconception-identity.ts`（`assertMisconceptionEvidenceTarget`） | 旧门禁保留为薄封装：直接委托权威入口，不再自行判断身份、归属或来源 |
| `memory/learner/profile-updater.ts`（`updateProfile`） | 新增/更新走 `assertMisconceptionUpdateAllowed` + `mergeMisconceptionRecords`（见 `identity-ambiguity-validation.md`） |
| `server/routes/learner.ts` | 误区 PATCH 只写人工字段（status/severity/repair_strategy），没有身份写入面 |

## 7. B1/B3 复用方式

B1/B3 不需要重写课程、身份、歧义或来源检查：

```ts
const target = resolveTrustedMisconceptionTarget(profile, {
  misconception_id: candidate.misconception_id,
  concept_id: candidate.concept_id,
  course_id: sessionCourseId,          // 服务端解析，不来自模型
  provenance_policy: "require_trusted",
  events,                              // 同一账本快照
});

if (target.status !== "trusted") {
  // 目标不可用于正式教学/正式证据；按 status 决定提示、降级或拒绝
  return;
}
// target.misconception 是唯一目标；target.provenance.proof_refs 是其身份依据
```

需要「允许历史来源未知但可继续记录」的场景（当前 Agent 关联）使用
`provenance_policy: "allow_unknown"`，并读取 `status` 区分
`trusted` / `provenance_unknown` / `course_unverified`，不要把后两者写成「可信」。

## 8. 无法获得正式资格时的行为

- 解析器返回非 `trusted`，且在 `require_trusted` 下由 `assertTrustedMisconceptionTarget` 抛出稳定错误码：
  `MISCONCEPTION_NOT_FOUND` / `_AMBIGUOUS` / `_OWNERSHIP_MISMATCH` / `_IDENTITY_CONFLICT` /
  `_COURSE_MISMATCH` / `_COURSE_UNVERIFIED` / `_UNCLASSIFIED_TARGET` /
  `_PROVENANCE_CONFLICT` / `_PROVENANCE_UNTRUSTED` / `_CONTEXT_MISSING`。
- 拒绝发生在账本追加之前（`recordEventAndUpdateProfile` 的 `validate`），因此不产生新事件、不改变误区状态。
- 历史记录本身不被删除、重命名、合并或拆分，仍然可读可诊断。
