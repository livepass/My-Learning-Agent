# E5.2-B0 身份冲突回归

日期：2026-12-01
修复前证据：`assets/before-fix/identity-ID01-ID08-before.txt`（E5.2-A-Final 原始运行，未改写）
修复后证据：`assets/after-fix/identity-ID01-ID08-after.txt`
原始观测：`assets/before-fix/ID01-ID08-before.json`、`assets/after-fix/ID01-ID08-after.json`

---

## 1. ID01–ID08 修复前后

| 编号 | 场景 | 修复前 | 修复后 | 结论 |
|---|---|---|---|---|
| ID01 | 同概念、同描述两次 | 1 条，2 个事件 ID | 1 条，2 个事件 ID（`misc_v2_…`） | 去重保持 |
| ID02 | 不同概念、同描述 | **1 条**，`concept_a`，2 个事件 | **2 条**，各 1 个事件；`concept_b` 不再丢事件 | 已修复 |
| ID03 | 不同课程、同描述 | **1 条**，课程 B 作用域 **0** 条 | **2 条**，课程 B 作用域 **1** 条 | 已修复 |
| ID04 | `混淆: 条件` vs `混淆/条件` | **1 条**（规范化碰撞） | **2 条** | 已修复 |
| ID05 | 前 24 字符相同、后缀不同 | **1 条**（截断碰撞） | **2 条** | 已修复 |
| ID06 | 中文长描述前 24 字符相同 | **1 条** | **2 条**，均为 `misc_v2_` 40 字符 ID | 已修复 |
| ID07 | `repairing` 再收到相同候选 | `repairing`，证据 1 | `repairing`，证据 1 | 语义不变 |
| ID08 | 课程作用域读取 | 课程 B **0** 条，其事件挂在课程 A | 课程 B **1** 条，证据只含自己的事件 | 已修复 |

修复后实际 ID 示例（来自 `ID01-ID08-after.json`）：

```text
ID02  concept_a → misc_v2_…
      concept_b → misc_v2_d6edf43c2a528260384395567f0d5e08
ID03  course_a  → 1 条
      course_b  → misc_v2_d6edf43c2a528260384395567f0d5e08
ID05  misc_v2_d136362325044732c0c1d773b6591114
      misc_v2_9e0dd032a01fd29d6fd08d9ec044b317
```

> 同一描述在 `concept_b` 下生成的 ID 在 ID02/ID03 中相同，这是预期：身份由 `(concept_id, 规范化描述)` 决定，与课程无关。

## 2. 新增身份测试 B0-ID09–ID18

文件：`apps/learning-agent/src/memory/learner/misconception-identity.test.ts`（18 用例，含 8 个解析/守卫用例）

| 编号 | 场景 | 实际结果 |
|---|---|---|
| ID09 | 完全相同输入重复生成 | ID 相同；`misc_v2_` + 32 hex |
| ID10 | 首尾空白、tab、换行 | 规范化后同一 ID |
| ID11 | NFC 组合/分解形式 | 同一 ID |
| ID12 | `变量 A` vs `变量 a` | 不同 ID；不做小写折叠 |
| ID13 | `混淆: 条件` vs `混淆/条件` | 不同 ID；标点保留 |
| ID14 | 空描述 / 纯空白 / NBSP | 规范化为 `""`；生成抛 `MISCONCEPTION_INVALID`；解析 `not_found` |
| ID15 | 4000 字符前缀 + 末字不同 | 不同 ID；完整内容参与 |
| ID16 | 不同概念、同描述 | 不同 ID |
| ID17 | 同 ID 但内容不同（模拟碰撞） | 诊断报 `versioned_id_content_mismatch`；创建路径拒绝复用（store 层 ID17 场景由 L07/`assertMisconceptionUpdateAllowed` 覆盖） |
| ID18 | ID 格式 | 长度 40，`^[a-z0-9_]+$`，`isVersionedMisconceptionId` 判定正确 |

## 3. 新增数量

| 项目 | 数量 |
|---|---|
| 修复前诊断用例（已改为正确契约） | 8（ID01–ID08） |
| 新增纯函数身份用例 | 18 |
| 新增存储层用例 | 32（L01–L10、W01–W12、R01–R09 + 1 快照） |
| 新增 HTTP 用例 | 6 |
| 合计本轮新增 | **56** |

## 4. 未覆盖

- 真实用户画像中已存在的跨知识点归并记录数量（不读取真实数据）；
- 两个 `misc_v2_` ID 真正发生 SHA-256 前 32 hex 碰撞的构造（概率约 2^-128 量级，仅验证了“同 ID 不同内容”的拒绝逻辑）；
- 语义相似但文字不同的误区合并（本阶段明确不做）。
