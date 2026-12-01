# E5.2-B0-Final 并发身份变更

日期：2026-12-01
文件：`memory/learner/misconception-identity.store.test.ts`（F05 组）

---

## 1. 为什么补这组

B0 的 W10/W11 只覆盖“同一去重键并发”，证明的是账本幂等，不是身份变化。真正危险的是：

```text
读到身份 A
    ↓
另一个写入创建/改写同一描述的身份
    ↓
旧写入仍按旧身份提交
```

## 2. 实验与结果

### F05-1：他概念同描述创建 + 本记录关联

```text
预置：A 记录（已由候选事件创建，provenance=trusted）
并发：
  ├─ 关联证据 → A 记录
  └─ 候选事件 → concept_b（同描述）
```

结果：

- 仍为 2 条记录；
- A 记录 `evidence_ids` = 候选事件 + 证据 ID（各 1）；
- B 记录只有自己的候选事件（`evt_*`）；
- 没有任何一方把事件写到对方记录。

### F05-2：同一目标的两条并发关联

```text
两条证据（不同 dedupe_key）同时关联 A
```

结果：

- 两条都 `recorded`；
- 误区 `status=repairing`；
- `evidence_ids` 中 `evd_*` 恰好 2 条，没有重复、没有丢失。

### F05-3：关联 + 身份改写

```text
并发：
  ├─ 关联证据 → A（trusted）
  └─ updateProfile 试图把同一 ID 的 concept 改为 concept_b
```

结果：

- 两个结果一成一败（`fulfilled` / `rejected`）；
- 导致 `rejected` 的是 `MISCONCEPTION_OWNERSHIP_MISMATCH`；
- 最终仍是 1 条记录、`concept_id=concept_a`、证据已写入。

## 3. 串行化来源

- 所有学员库写入经 `recordEventAndUpdateProfile` / `mutateProfile` 的同一 `withMutex`；
- 身份校验在锁内、`appendEvent` 之前；
- 没有新增锁，也没有第二套写路径；
- 课程绑定是另一个存储，其并发语义见 `session-course-validation.md` §4（提交前二次解析，不声称跨存储原子）。

## 4. 未覆盖

- 多进程同时写同一学员目录（既有 writer lock 机制，本轮未构造）；
- 并发 correction 与身份改写同时发生；
- 高并发（>2）下的公平性与吞吐（本轮只验证正确性）。
