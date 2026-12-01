# E5.2-B0 误区身份设计

日期：2026-12-01
分支：`fix/e52-b0-misconception-identity`
基准：`030c0621e509cc26c7cd3ad26fb4bdae7b31e9df`（tree `c97bdf27…`）
前置：E5.2-A-Final `IDENTITY_COLLISION_CONFIRMED`

---

## 1. 原有身份冲突的根因

```ts
// memory/learner/auto-profile.ts（修复前）
const id = `misc_${normalizeIdPart(trimmed).slice(0, 24)}`;
let m = profile.misconceptions.find((x) => x.misconception_id === id);
```

四个独立缺陷叠加：

| # | 缺陷 | 后果 |
|---|---|---|
| 1 | 身份只含描述，不含 `concept_id` | 不同知识点/课程的同一描述被合并（A-Final ID02/ID03/ID08） |
| 2 | `normalizeIdPart` 把 `:`、`/`、空格等一律折叠为 `_` | 语义不同的描述碰撞（ID04） |
| 3 | 外层 `.slice(0, 24)` 截断 | 前 24 字符相同的长描述碰撞（ID05/ID06） |
| 4 | 查找只比较 `misconception_id` | 一旦碰撞，后来者的事件被写进先创建者的记录 |

另有一个契约问题：`misconception.evidence_ids` 同时存 `evt_*`（候选来源事件，auto-profile 写入）与 `evd_*`（结构化证据，state-engine 写入），不能作为“修复证据数量”。

---

## 2. 新身份算法

模块：`apps/learning-agent/src/memory/learner/misconception-identity.ts`

```ts
const payload = JSON.stringify(["misconception-v2", conceptId, canonicalDescription]);
const digest = createHash("sha256").update(payload, "utf8").digest("hex");
const id = `misc_v2_${digest.slice(0, 32)}`;
```

| 项目 | 决定 | 理由 |
|---|---|---|
| 身份输入 | `concept_id` + 完整规范化描述 | 知识点是误区的最小归属；描述是区分同知识点多条误区的唯一稳定信息 |
| 序列化 | `JSON.stringify([...])` | 无歧义：避免 `"a"+"b"` 与 `"ab"+""` 之类的拼接碰撞 |
| 哈希 | SHA-256（`node:crypto`） | 已有依赖，无新增第三方包；确定性、无随机盐 |
| 截断 | 取前 32 hex = 128 bit | 生日界约 2^64 次插入才有 50% 碰撞；并且命中后仍做内容校验（§5） |
| 长度 | 8 + 32 = 40 字符 | 仅 `[a-z0-9_]`，满足现有 id 安全字符与存储约束（ID18） |
| 大小写/标点 | **保留** | `变量 A` 与 `变量 a`、`混淆: 条件` 与 `混淆/条件` 是不同误区 |
| 中文 | **保留** | 中文描述直接参与哈希，不再依赖 CJK 字符拼进 id |

## 3. 规范化规则

```ts
value.normalize("NFC")        // Unicode 等价形式统一
     .replace(/\s+/gu, " ")   // 连续空白折叠为一个空格
     .trim();                 // 去首尾空白
```

只有这三步，均为**无损**操作：

- 不截断；
- 不删除标点；
- 不把特殊字符统一替换；
- 不删除中文；
- **不转小写**。

规范化结果为空（空串/纯空白/NBSP）时：不创建误区，`createMisconceptionId` 抛 `MISCONCEPTION_INVALID`。

## 4. 知识点与课程身份

核查结论：**`concept_id` 在 learner profile 内已经是全局唯一身份**。

| 证据 | 位置 |
|---|---|
| 知识状态按 `concept_id` 合并 | `profile-updater.ts`：`mergeById(..., "concept_id")` |
| 投影以 `concept_id` 去重 | `state-engine.ts::projectLearnerKnowledge` 的 `Set` |
| 状态查找只按 `concept_id` | `projection.ts::ensureKnowledgeState` |
| 课程作用域从状态推导 | `courses.ts::readLearnerScope`、`plan-adjustments.ts` |

因此没有把可变的 `course_id` 放进哈希：同一个 `concept_id` 只对应一个知识状态、一个课程归属。若将来允许“同一 concept 在两个课程下各自独立”，那属于知识点模型变更，需要单独设计，不在本轮偷改。

课程归属仍是“知识状态的 `course_id`”。误区不带 `course_id` 的现状**未改变**，避免历史数据迁移。

## 5. 哈希冲突保护

生成 ID 相同不等于身份相同。三个位置都做内容比对：

1. **创建**（`auto-profile.ts`）：命中同 ID 记录时，比较 `concept_id` 与规范化描述；不一致则**拒绝复用、拒绝覆盖**，记录 `warn` 并跳过该候选。
2. **更新**（`assertMisconceptionUpdateAllowed`）：版本化 ID 若与新描述算出的 ID 不同 → `MISCONCEPTION_IDENTITY_CONFLICT`。
3. **诊断**（`findMisconceptionIdentityIssues`）：`versioned_id_content_mismatch` 只读上报，不改数据。

## 6. 身份解析契约

```ts
type MisconceptionIdentityStatus =
  | "resolved"            // 唯一目标
  | "not_found"           // 本知识点没有匹配
  | "ambiguous"           // 同一知识点内多条匹配
  | "ownership_mismatch"  // ID 存在，但属于别的知识点
  | "legacy_conflict";    // 同一 ID 出现在多个知识点（历史归并）
```

- 按描述解析时，**其他知识点的同描述记录放在 `foreign`**，永不作为合并目标（这正是旧缺陷的反面）。
- 按 ID 解析时，重复 ID 跨知识点 → `legacy_conflict`；同知识点重复 → `ambiguous`。

## 7. 未采用方案

| 方案 | 未采用原因 |
|---|---|
| 保留描述 ID，只在查找时加 `concept_id` | 仍会因规范化/截断碰撞；且新记录无法自证身份 |
| 用 `concept_id + 描述全文` 直接拼进 ID | 长度不可控、含空格标点，不适合作为 id/文件名/URL |
| 短哈希（8 hex） | 碰撞概率对长期画像不可接受，且截断后仍需内容校验 |
| 引入语义相似度合并 | 任务明确禁止；语义归并属于后续阶段 |
| 把 `course_id` 纳入哈希 | `concept_id` 已唯一确定课程；加入可变字段会让同一误区在换绑课程后换 ID |
| 批量重命名历史 `misc_*` | 会打断证据、人工状态与账本引用（见 `legacy-compatibility.md`） |
