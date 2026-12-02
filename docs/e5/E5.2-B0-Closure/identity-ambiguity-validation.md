# E5.2-B0-Closure：身份歧义阻断验证（C02 + C01 读侧）

本文件记录「不得制造、不得放行同知识点同描述歧义」的证据。
原始日志：`assets/before-fix/`、`assets/after-fix/`、`assets/targeted-tests/`。

---

## 1. 问题定义

同一知识点下两条误区共用同一规范化描述时，「哪一条是目标」没有唯一答案：

- 按描述解析（`resolveMisconceptionByDescription`）返回 `ambiguous`；
- 按 ID 解析（`resolveMisconceptionById`）却能各自 `resolved`。

修复前，证据关联门禁只按 ID 解析，于是出现了「按描述拒绝、按 ID 放行」的差异（R01）。
批量画像更新也只在单条记录内做检查，于是可以新增一条 v2 记录与既有历史记录同描述（R02）。

## 2. 修复前复现（父提交 acfdf84）

```
R01.resolution  byDescription=ambiguous  byIdM1=resolved  byIdM2=resolved
R01.gate        m1Accepted=true  m1LedgerDelta=1  m2Accepted=true  m2LedgerDelta=1
R02             updateAccepted=true  count=2  byDescription=ambiguous
```

结论：两条记录都拿到了证据关联（账本 +2），且画像里出现了同知识点同描述的 v2 孪生记录。

## 3. 修复后

```
R01.gate  m1Accepted=false  m1Code=MISCONCEPTION_AMBIGUOUS  m1LedgerDelta=0
          m2Accepted=false  m2Code=MISCONCEPTION_AMBIGUOUS  m2LedgerDelta=0
R02       updateAccepted=false  updateCode=MISCONCEPTION_AMBIGUOUS
          count=1  ids=["misc_old_a"]  byDescription=resolved  persistedVersion=2
```

`persistedVersion` 未增长，说明被拒绝的更新没有落盘（不是「先写后报错」）。

## 4. 阻断机制

### 4.1 读侧：权威解析检查同描述歧义

`resolveTrustedMisconceptionTarget` 在按 ID 解析成功后，额外执行一次
`resolveMisconceptionByDescription(profile, target.concept_id, target.description)`：

- 返回 `ambiguous`，或存在其他同描述记录 → `status: "ambiguous"`，`competitors` 返回全部竞争者；
- 该检查位于「身份唯一」之后、「未归类」之前。

因此即使 ID 本身唯一，只要描述在同一知识点下不唯一，就不存在权威目标。
按 ID 直接读取（`resolveMisconceptionById`）**保持原样**：它是历史读取，不是资格判定。

### 4.2 写侧：整批记录的最终集合检查

`assertMisconceptionUpdateAllowed` 的三层规则（`profile-updater.updateProfile` 调用）：

1. **单条记录**：ID/知识点/描述非空；ID 与知识点首尾不得有空白（校验值与持久化值一致，R05）；
   新增记录必须是 v2 且 `id === createMisconceptionId(concept, canonical(description))`；
   既有记录不得改知识点；v2 记录不得保留 ID 而改描述。
2. **合并结果**：`mergeMisconceptionRecords` 按（规范化）ID 替换/追加，校验的是**将要持久化的那个集合**，
   而不是请求片段。
3. **整批不新增碰撞**：对「规范化 ID」与「(知识点, 规范化描述)」两个键分别统计分组，
   只拒绝**会让某个 ≥2 的分组变大**的请求。

第 3 条是关键：它既阻止新歧义，又不因为画像里**已经存在**的历史歧义而全局拒绝无关编辑。

### 4.3 原子性

`updateProfile` 在 `mutateProfile` 的 mutator 中先校验、后赋值；校验抛错时 mutator 抛出，
`saveProfileLocked` 不会被调用，因此整批请求不会产生部分写入（U08/U09 断言 `version` 与内容都不变）。

## 5. 验收对照

| 编号 | 场景 | 测试 | 结果 |
| --- | --- | --- | --- |
| T05 | 同知识点同描述、不同历史 ID → 拒绝权威关联（真实写入路径） | `misconception-trusted-target.test.ts` › T05 + C05 | PASS（`MISCONCEPTION_AMBIGUOUS`，账本 +0，两条记录 `evidence_ids` 均为空） |
| T06 | 历史 ID 与 v2 ID 同描述 → 拒绝权威关联（真实写入路径） | 同上 › T06 | PASS（两条路径均拒绝，账本 +0） |
| T15 | 普通历史读取保留可读性 | 同上 › T15 | PASS（按描述 `ambiguous`，按 ID 仍可分别解析） |
| U01 | 新增合法 v2 目标 | `misconception-write-guard.test.ts` › U01 | PASS |
| U02 | 新增任意历史格式 ID | 同上 › U02 + U03 | PASS（`MISCONCEPTION_IDENTITY_CONFLICT`，版本不变） |
| U03 | 新增错误 v2 ID | 同上 › U02 + U03 | PASS |
| U04 | 已有历史记录时新增同描述 v2 | 同上 › U04 | PASS（拒绝，记录数 1，描述解析仍 `resolved`） |
| U05 | 更新历史描述制造歧义 | 同上 › U05 | PASS（拒绝，原描述未变） |
| U06 | 更新人工状态/严重度/置信度/修复策略 | 同上 › U06 | PASS（三项 manual 印章均写入） |
| U07 | 跨知识点合法同描述 | 同上 › U07 | PASS |
| U08 | 同批次制造新歧义 | 同上 › U08 | PASS（整批拒绝，版本与 ID 集合不变） |
| U09 | 非法批量含合法更新 | 同上 › U09 | PASS（合法那条的 severity 与 manual 均未变） |
| U10 | 规范化校验与持久化身份一致 | 同上 › U10 | PASS（存储 ID = `createMisconceptionId(存储知识点, 存储描述)`；空白身份字段被拒） |
| U11 | 已存在历史冲突时修改无关记录 | 同上 › U11 | PASS（未被阻断，记录数不变） |
| U12 | 合法历史自动候选重复出现 | 同上 › U12 | PASS（复用 `misc_old_a`，证据追加不新建） |
| G14 | HTTP 误区接口无身份写入面 | `server.e52-b0-identity.test.ts` › B0-Closure/G14 | PASS（PATCH 携带 description/id 被忽略，只写入人工字段） |

## 6. R05：身份字段空白

修复前：

- `misc_v2_xxx `（尾随空格）被接受并持久化，此后 `resolveMisconceptionById("misc_v2_xxx")` 永远 `not_found`
  —— 一条无法被引用的记录；
- ` concept_a` 被接受并持久化，此后按 ID 解析返回 `ownership_mismatch`。

修复后两者都以 `MISCONCEPTION_INVALID` 拒绝（校验值 = 持久化值）。

描述内部的连续空白与 NFC **不是**缺陷：存储保留原始描述，身份用规范化值计算，
解析时同样规范化，因此 `混淆  两个概念的适用条件` 仍能按 `混淆 两个概念的适用条件` 解析到
（`R05.spacedDescription*`，标记为 `NOT_REPRODUCED_WITH_EVIDENCE`，未做修改）。

## 7. 已知限制

- 修复前已经写入的空白 ID / 空白知识点记录**不会**被自动重命名：`resolveMisconceptionById` 按原值比较，
  这类记录仍然是「不可寻址」的。它们会在 `findMisconceptionIdentityIssues` 中以
  `legacy_id_format` / `versioned_id_content_mismatch` 出现，需要人工处理。
- 已经存在的同知识点同描述歧义不会被合并、拆分或重命名，只会：
  (a) 被 `findMisconceptionIdentityIssues` 以 `same_concept_shared_description` 报告；
  (b) 被权威解析拒绝；
  (c) 阻止该分组继续扩大。
