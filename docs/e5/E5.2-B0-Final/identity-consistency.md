# E5.2-B0-Final 身份一致性（F03/F04）

日期：2026-12-01
文件：`memory/learner/misconception-identity.ts`
测试：`misconception-identity.test.ts`（22 用例）

---

## 1. F03：新增记录必须自证身份

### 修复前

```ts
const current = sameId[0];
if (!current) continue;   // 新记录直接放行，任意 legacy ID 都能入库
```

复现（`assets/before-fix/repro-before.txt`）：

```text
B0BEFORE {"id":"F03","newLegacyId":"allowed"}
```

### 修复后

```ts
if (!current) {
    if (!isVersionedMisconceptionId(id)) throw IDENTITY_CONFLICT("新增误区必须使用版本化身份");
    if (createMisconceptionId(concept, canonical) !== id) throw IDENTITY_CONFLICT("新增误区的版本化 ID 与内容不一致");
    continue;
}
```

```text
B0BEFORE {"id":"F03","newLegacyId":"rejected:MISCONCEPTION_IDENTITY_CONFLICT"}
```

| 输入 | 结果 |
|---|---|
| 新记录 + `misc_new_legacy` | 拒绝 |
| 新记录 + `misc_v2_deadbeef`（哈希不符） | 拒绝 |
| 新记录 + 正确哈希 | 允许 |
| 已有 legacy 记录 + 编辑 severity | 允许（历史记录不能因为格式被冻结） |

影响面：`updateProfile`（`update_learner_profile` 工具、未来导入）、任何直接调用者。`auto-profile` 本来只用 v2，不受影响。

## 2. F04：两条解析路径同一套可信标准

### 修复前

| 路径 | 检查 | 结果 |
|---|---|---|
| `resolveMisconceptionById` | ID + 可选概念 | 版本化 ID 被篡改仍返回 `resolved` |
| `resolveMisconceptionByDescription` | 概念 + 规范化描述 | 不检查版本化 ID 是否匹配内容 |

复现：

```text
B0BEFORE {"id":"F04","resolution":"resolved"}
```

### 修复后

```ts
export function hasConsistentMisconceptionIdentity(item: Misconception): boolean {
    if (!isVersionedMisconceptionId(item.misconception_id)) return true;   // legacy 无法自证
    return createMisconceptionId(item.concept_id, item.description) === item.misconception_id;
}
```

两条解析路径在唯一命中后都会调用它，不一致返回 `identity_conflict`：

```text
B0BEFORE {"id":"F04","resolution":"identity_conflict"}
```

| 场景 | 按 ID | 按描述 |
|---|---|---|
| v2 ID 与内容一致 | resolved | resolved |
| v2 ID 被篡改 | identity_conflict | identity_conflict |
| legacy 记录（概念+描述匹配） | resolved | resolved |
| legacy 无法自证但内容被改 | resolved（见 §3） | resolved |

消费方：`assertMisconceptionEvidenceTarget` 对 `identity_conflict` 抛 `MISCONCEPTION_IDENTITY_CONFLICT`；`updateProfile` 对版本化 ID 的描述变更同样拒绝（B0 已有）。

## 3. 明确保留的限制

legacy ID 不编码内容，系统无法判断它“本来对应哪条描述”。因此：

- 只要概念与规范化描述匹配，legacy 记录仍可作为目标；
- 不能把 legacy 的 `resolved` 解读为“内容已验证”；
- 新数据不再产生 legacy ID（F03），历史记录只增不改。

## 4. 状态枚举

```text
resolved            唯一、内容一致
not_found           本概念无匹配
ambiguous           同概念多条匹配
ownership_mismatch  ID 属于其他概念
legacy_conflict     同一 ID 出现在多个概念（历史归并）
identity_conflict   版本化 ID 与内容不一致（新增）
```

## 5. 未验证

- 真实历史画像里 legacy 记录被手工改写的比例；
- 版本化 ID 与描述同时被改（只能同时改两者才能伪造，属于数据篡改，不在本轮威胁模型内）。
