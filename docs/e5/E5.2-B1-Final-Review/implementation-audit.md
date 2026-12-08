# 生产实现审查

审查对象 `c6cf744`。逐项核对声明与代码，不采信研发文档结论。

## 1. F01 历史来源

| 声明 | 实际代码 | 结论 |
|---|---|---|
| 历史首条引用不再获得正式资格 | `misconception-identity.ts`：`provenance.authoritative_proof === false` 时 `require_trusted` 返回 `provenance_unknown` | 成立 |
| 保留历史兼容分类 | 缺失 marker 时 `provesOrigin` 仍按 `evidence_ids[0]` 给 `proof: true`，但 `authoritative: false` | 成立 |
| 禁止推断式回填 | `auto-profile.ts` 创建时写 marker；空引用追加写 `null`；`projection.ts` 重建保留现有行 | 成立 |
| 普通更新不能伪造来源 | `profile-updater.ts` 受保护字段校验；A06 独立实验被拒 | 成立 |

## 2. F02 教学邀请

| 声明 | 实际代码 | 结论 |
|---|---|---|
| 教学开始记录 claim | `chat.ts`：stream 用 `state.turnId`；`beginTeachingTarget` 写 `pending_teaching_target` | 成立 |
| 仅完成且持久化才生成邀请 | `outcome.type === "completed" && persistence.persisted` 才 `completeTeachingTarget`；否则 `abandon` | 成立 |
| 客户端只回显 handle | `sessions.ts` POST 只接受 `teaching_offer_id`；target/concept/course 与存储邀请比对 | 成立 |
| 同知识点替换拒绝 | V1 独立实验 409 `teaching_offer_target_mismatch` | 成立 |
| 跨会话 | 要求 `teaching_session_id === 当前会话`；跨会话拒绝 | 产品约束，见 L12 |
| 导航交接 | `navigation.ts` 的 `setActionIntent`/`clearActionIntent` 已写入/清除 `action_repair_offer_id` 与 `action_misconception_id` | 成立（研发阶段补修） |

## 3. F03 异步提交

| 声明 | 实际代码 | 结论 |
|---|---|---|
| 出题前捕获 offer | gate 返回 `repairTarget` + `repairOfferId` | 成立 |
| 生成后复查当前 offer | `revalidateRepairTarget` 重读记录，比较 `pending_repair_target.offer_id` 与 `teaching_offer.offer_id` | 成立（C01 通过） |
| 生成后复查课程 | `resolveCourseContext` + `liveWritable` | 成立（C02 通过） |
| 生成后复查目标资格 | 重新 `loadProfile`/`loadEvents`，B0 权威入口 | 成立（C04/C05 通过） |
| **生成后复查会话写入资格** | **缺失**：未调用 `isSessionManuallyArchived`；`commitQuestion` 的 `sessionExists` 只看文件存在 | **不成立（C03 FAIL）** |
| 同记录锁检查 offer | `commitQuestion(expectedRepairOfferId)` 在 `runExclusive` 内比较 | 成立 |
| 重放/幂等 | question-service 先 replay；C08/C09 通过 | 成立 |

### C03 代码证据

`server/routes/sessions.ts`：

```text
refusesReadOnlySessionWrite()            // 正常 gate，检查 isSessionManuallyArchived
revalidateRepairTarget() {               // 生成后复查
  learningRecordStore.get()              // offer
  resolveCourseContext()                 // 课程
  loadProfile() / loadEvents()           // 目标资格
  // 没有会话归档检查
}
```

`learning/record-store.ts` 的 `commitQuestion` 只通过 `sessionExists()` 判断文件存在；归档会话文件仍在，因此放行。

## 4. F04 生成器

| 声明 | 实际代码 | 结论 |
|---|---|---|
| 目标进入 prompt | `question-generator.ts` 的 `misconception` 参数与 `## 本次针对性验证` 块 | 成立 |
| 普通题无条件 | 只有 `repairTarget` 存在时才传 | 成立 |
| 模型不能替换目标 | 生成结果只用服务端 `repairTarget` 构造题目；模型顶层注入被 422 拒绝 | 成立 |
| 知识点标签权威 | `sessions.ts` 正式验证题使用 L1 `concept_name` | 成立（研发阶段补修） |

## 5. 边界

未发现 B2/B3 新实现；未修改掌握度/稳定性/证据权重/推荐/调度等冻结范围。`b2_evidence` 是既有课程任务证据概念，不是 E5.2-B2。

## 6. 结论

F01、F02、F04 的实现与声明基本一致；F03 的实现遗漏了任务书要求的"会话仍然允许学习写入"复查，构成核心缺陷。
