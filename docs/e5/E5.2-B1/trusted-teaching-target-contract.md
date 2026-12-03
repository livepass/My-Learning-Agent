# E5.2-B1：服务端权威教学目标契约

## 1. 目标从哪来

```
模型 / 客户端：只提供 misconception_id 候选
        ↓
POST /api/sessions/:id/learning/repair-target   （会话 + 服务端解析的课程）
        ↓
resolveRepairTarget()  → B0 assert/resolveTrustedMisconceptionTarget(require_trusted)
        ↓
     合格 → MisconceptionRepairOffer（冻结快照 + offer_id）写入学习记录
     不合格 → 409 + 稳定 code（不建立目标，教学仍可普通进行）
```

`learning/repair-target.ts` 不复写任何身份、歧义、课程或来源规则：它只调用 B0 的权威入口，并补两条 B1 契约：

- **生命周期**：`active` / `repairing` 可成为目标；`resolved` / `stale` 返回 `not_repairable`；
- **快照**：把服务端确认的身份、知识点、课程、描述、画像版本、确认时间与来源写成一个可持久化的对象。

## 2. 目标结构

```ts
interface MisconceptionRepairTarget {
  target_version: 1;
  misconception_id: string;   // 服务端解析结果
  concept_id: string;         // 请求上下文（服务端已校验归属）
  course_id: string;          // 会话绑定解析
  description: string;        // 确认时的描述快照
  profile_version: number;    // 确认时的 L1 版本
  confirmed_at: string;
  source: "learner_selected" | "agent_proposed";
}
interface MisconceptionRepairOffer extends MisconceptionRepairTarget {
  offer_id: string;           // rto_<sha256(session,target)[:24]>，绑定会话
}
```

目标对象**不包含**画像副本、账本引用或可信分类文本。

## 3. 拒绝码（与 B0 状态一一对应）

`not_found` / `ambiguous` / `ownership_mismatch` / `identity_conflict` / `course_mismatch` /
`course_unverified` / `unclassified` / `provenance_conflict` / `provenance_unknown` / `context_missing`
（来自 B0 注解），另加 `no_candidate`、`not_repairable`、`target_changed`、`offer_missing`、`offer_mismatch`。

## 4. 三种可用性

| 情形 | 行为 |
| --- | --- |
| 普通学习目标 | 不携带目标；行为与 E5.1 完全一致 |
| 正式误区修复目标 | 教学上下文写入“本次教学目标”；验证邀请携带目标；出题冻结目标 |
| 请求了修复但目标不合格 | 教学照常进行，上下文明确“没有建立正式目标，按普通讲解进行”，不生成正式验证邀请 |

`misconception_id` 缺失时**不会**自动进入修复模式（`B110`）。

## 5. 教学上下文

`formatActionContextForModel` 在目标存在时追加：

```
## 本次教学目标（服务端已确认的误区修复目标）
- 要纠正的具体误区：<description>
- 这是本轮唯一的修复目标…
- 讲解结束时提出一道针对该误区的检查题…
```

目标不可用时追加强调“按普通讲解进行，不要宣称正在修复某条具体误区”。

## 6. 验收

| 编号 | 场景 | 测试 | 结果 |
| --- | --- | --- | --- |
| B101 | 当前课程内合法可信误区 | `B101` | PASS |
| B102 | 不存在误区 | `B102…B108` | PASS（`not_found`） |
| B103 | 其他知识点 | 同上 | PASS（`ownership_mismatch`） |
| B104 | 其他课程 | 同上 | PASS（`course_mismatch`） |
| B105 | 歧义 | 同上 | PASS（`ambiguous`） |
| B106 | 来源污染 | 同上 | PASS（`provenance_conflict` 或 `provenance_unknown`） |
| B107 | 来源未知 | 同上 | PASS（`provenance_unknown`） |
| B108 | 课程未知 | 同上 | PASS（`context_missing`） |
| B109 | 客户端伪造目标 | `B109` | PASS（候选未通过解析时不产生目标） |
| B110 | 普通知识点教学 | `B110` | PASS（无目标、无拒绝文案） |
