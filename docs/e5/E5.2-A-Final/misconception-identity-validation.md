# E5.2-A-Final 误区身份冲突验证

结论：**`IDENTITY_COLLISION_CONFIRMED`** —— 误区 ID 只由描述生成，跨知识点、跨课程、规范化相同与 24 字符截断相同四类冲突全部复现，并造成错误合并与跨课程归属污染。

脚本：`apps/learning-agent/src/e52-a-final-verification.test.ts`（`ID01–ID08`）
日志：`assets/final-test-logs/final-verification-final.txt`
数据：`assets/identity-collision/ID01-ID08.json`

---

## 1. 真实生成规则

`memory/learner/auto-profile.ts`：

```ts
function normalizeIdPart(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._\-\u4e00-\u9fa5]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 64);
}

const id = `misc_${normalizeIdPart(trimmed).slice(0, 24)}`;
let m = profile.misconceptions.find((x) => x.misconception_id === id);
```

逐项含义：

| 步骤 | 实际行为 |
|---|---|
| `trim()` | 去掉首尾空白 |
| `toLowerCase()` | 仅影响拉丁字母 |
| `[^a-z0-9._\-\u4e00-\u9fa5]+ → "_"` | **保留**中文（`\u4e00-\u9fa5`）、字母、数字、`.`、`_`、`-`；其余字符（含空格、冒号、斜杠、标点）连续段折叠为一个 `_` |
| 去首尾 `_` | 避免 `misc__` |
| `.slice(0, 64)` | 再被外层 `.slice(0, 24)` 截断，实际有效长度 **24 个字符** |
| `find` | **只比较 `misconception_id`，不比较 `concept_id`、不比较课程** |

由此可知：ID 是“描述前 24 个字符的 slug”，既不含知识点身份，也不含课程身份。

---

## 2. ID01–ID08 实际结果

| 编号 | 场景 | 实际结果 | 判定 |
|---|---|---|---|
| ID01 | 同一知识点、相同描述两次 | 1 条记录（`misc_混淆两个概念的适用条件`），`evidence_ids = [evt_d078c5b0, evt_e4e93b4e]` | 去重正常 |
| ID02 | 不同知识点（`concept_a` / `concept_b`）、相同描述 | **1 条记录**，`concept_id = concept_a`，`evidence_ids` 长度 2（含 `concept_b` 的事件 `evt_8672eb60`） | **错误合并** |
| ID03 | 不同课程（`course_a` / `course_b`）、相同描述 | **1 条记录**，归属 `concept_a / course_a`；`course_a` 作用域 1 条，`course_b` 作用域 **0 条** | **跨课程归并** |
| ID04 | `混淆: 适用条件` vs `混淆/适用条件` | 规范化后同为 `混淆_适用条件` → 1 条，描述保留第一条 | **规范化冲突** |
| ID05 | `abcdefghijklmnopqrstuvwx-one` vs `…-two`（前 24 字符相同） | 1 条 `misc_abcdefghijklmnopqrstuvwx` | **截断冲突** |
| ID06 | 中文描述（24 字符前缀相同） | ID 正常生成（保留中文），但两条描述合并为 1 条；`id` 长度 29（`misc_` + 24 字符） | 中文可用，但**截断冲突** |
| ID07 | 已有 `repairing` 记录再次收到同描述候选 | 状态保持 `repairing`，仅追加事件 ID | 不会错误重新激活 |
| ID08 | 错误归并后按课程读取 | `course_a` 作用域 1 条，`course_b` 作用域 **0 条**；合并记录的 `evidence_ids` 含课程 B 事件 | **课程 B 丢失自己的误区** |

### 2.1 ID08 的完整证据链

```text
课程 A 事件 evt_0fc40f08（concept_a）
    ↓ 创建 misc_混淆两个概念的适用条件（concept_a）
课程 B 事件 evt_e78fc997（concept_b）
    ↓ 同 ID 命中，不比较 concept_id
合并：仍为 1 条，concept_id 仍是 concept_a，evidence_ids 长度 2
    ↓
按知识状态 course_id 归属读取
course_a → 1 条；course_b → 0 条
```

即：课程 B 的学习事件成为课程 A 误区记录的证据，而课程 B 自己看不到任何误区。

---

## 3. 附带发现：`evidence_ids` 混用两种身份空间

| 写入路径 | 写入内容 | 示例 |
|---|---|---|
| `auto-profile.updateMisconceptionsFromEvent` | `event.event_id` | `evt_d078c5b0` |
| `state-engine.applyEvidenceToLinkedMisconception` | `evidence.evidence_id` | `evd_4a176fd2` |

同一个 `misconception.evidence_ids` 数组可能同时包含 `evt_*` 与 `evd_*`。E5.2-B 若用该数组判断“有多少条正式作答证据”，会同时数进“模型候选事件”，结论会偏高。**可信计数必须走有效证据视图（`buildEffectiveEvidence`）并按 `evd_*` 过滤。**

---

## 4. 风险分类

| 问题 | 类型 | 是否阻断 E5.2-B |
|---|---|---|
| 不同知识点同描述合并 | 已确认缺陷 | **是**（目标误区可能属于别的知识点） |
| 不同课程同描述合并 | 已确认缺陷 | **是**（证据可能写入错误课程作用域） |
| 规范化相同合并 | 已确认缺陷 | 是（低概率但同样破坏唯一性） |
| 24 字符截断合并 | 已确认缺陷 | 是（长描述常见） |
| 改述后生成新 ID | 设计限制 | 否（E5.2-C 再做归并） |
| `evidence_ids` 混用身份空间 | 契约模糊 | 是（影响证据计数） |

对 E5.2-B 的直接含义：**在写入任何 `misconception_id` 正式证据之前，必须先让 `(concept_id, misconception_id)` 唯一且可校验**，否则“服务端回查误区属于该知识点”这一步在跨课程场景下会通过错误的记录。

---

## 5. 最小修复建议（不在本轮实施）

1. **新 ID 纳入知识点**：`misc_<conceptSlug>_<descSlug>`，或保留可读前缀 + 短哈希；长度上限需覆盖 concept 部分。
2. **查找条件加 `concept_id`**：`find(x => x.misconception_id === id && x.concept_id === conceptId)`；即使 ID 碰撞，也不会跨知识点合并。
3. **历史数据不批量重命名**：读取时按 `(concept_id, misconception_id)` 解析；对已合并的跨课程记录标记 `legacy_collision`，由人工确认拆分，不做自动迁移。
4. **重建一致**：`concept_id` 取 `event.context.concept_ids[0]`，与创建时一致；禁止把不同 concept 的候选写入同一记录。
5. **正式证据前回查三元组**：`(concept_id, misconception_id, course_id)` 全部匹配才接受；客户端字段只是声明。
6. **证据计数改用有效证据视图**，并区分 `evt_*` / `evd_*`。

## 6. 未验证

- 真实用户画像中已存在的跨课程合并记录数量（本轮不读取真实数据）；
- 历史 `resolved/stale` 记录在拆分后的状态归属（需产品定义）；
- 课程删除（`forgetCourseProfileData`）与合并误区的交互（本轮未构造）。

---

## 7. 后续状态（E5.2-B0，2026-12-01）

本文件记录的冲突已在 E5.2-B0 修复：

- 新身份 `misc_v2_<sha256(concept_id + 规范化完整描述)[0..32]>`；
- 跨知识点/跨课程不再合并，课程 B 可读取自己的记录；
- 历史 `misc_*` 不重命名，按“概念 + 描述”复用；
- 证据与更新入口在提交前校验归属。

修复前后对照与门禁见 `docs/e5/E5.2-B0/collision-regression.md`、`docs/e5/E5.2-B0/acceptance.md`。
本文件的原始实验结论保持原样，仅作状态标注。
