# E5.2-B1-Final F03 — 异步生成后的权威复查与提交一致性

## 1. 修复前复现

`assets/before-fix/repro.txt` 使用确定性 Provider 屏障（模型进入生成后暂停，期间发生合法状态变化，再释放），不是固定 sleep：

```
[R03-offer-switch] {"initial_offer":"rto_056e…","current_offer_before_release":"rto_1919…",
  "changed":true,"m2_status":200,"revision_before":1,"revision_after":2,
  "response_status":200,"questions":1,"frozen":{… M1 …}}
[R04-course-archive-during-generation] {"archive_status":200,"response_status":200,
  "error":null,"questions":1,"frozen":{… M1 …}}
```

R03/R04 结论：**风险复现**。生成期间当前 offer 已合法切换到 M2、或课程被归档，旧的 M1 请求仍以 200 提交了 M1 题目。`setPendingRepairTarget()` 不增加检查点 revision，单纯依赖 `expected_revision` 无法防止旧目标请求提交。

## 2. 出题前捕获的权威上下文

`server/routes/sessions.ts` 的 `validateRequest` gate 在生成开始前从服务端记录读取并冻结：

- `teaching_offer.offer_id`、`pending_repair_target.offer_id` 与 `request.repair_offer_id` 必须三者一致；
- 实时课程上下文（`courseContext`）；
- `revalidateRepairTarget()` 用 B0 权威入口重新解析目标（身份、课程、来源、`authoritative_proof`）；
- 结果以 `repairTarget` 与 `repairOfferId` 传给 `generateAndCommitQuestion()`，不来自请求体。

## 3. 模型返回后、持久化前的复查

`revalidateRepairTarget` 回调（`server/routes/sessions.ts`）按顺序重新检查：

1. 重新 `learningRecordStore.get()` 读取实时会话记录；
2. `pending_repair_target.offer_id === request.repair_offer_id` 且 `teaching_offer.offer_id === request.repair_offer_id`，否则 `repair_target_changed`；
3. `resolveCourseContext()` **实时**重新解析课程绑定；
4. 课程仍可写（`status === "course" && !courseArchived && courseStatus === "in_progress"`），且实时课程 ID 与请求开始时、与目标 `course_id` 都一致，否则 `course_mismatch` / `course_unavailable`；
5. 重新 `loadProfile()` + `loadEvents()`，用 `revalidateRepairTarget()` 复查误区身份、描述、归属与正式资格；
6. 以上全部通过才允许进入提交。

## 4. 同一会话记录写入边界

`apps/learning-agent/src/learning/record-store.ts` 的 `commitQuestion()` 新增 `expectedRepairOfferId`，检查与题目追加处在**同一个 `runExclusive(filePath)` 序列化写入边界**内：

```text
读取当前记录 → current.pending_repair_target.offer_id === expected
            && current.teaching_offer.offer_id === expected
            → 常规状态机/revision 检查 → 追加题目
```

`question-service.ts` 把 gate 的 `repairOfferId` 原样传入。没有新增第二套会话锁；跨学习者存储与课程存储的窗口仍作为已知限制保留，但同一会话记录内部的一致性问题已在该锁内解决。

## 5. 重放与幂等

`question-service.ts` 的既有 replay 分支优先于 gate：`request_id` 命中已提交题目时，若 fingerprint 一致则返回原题（`created: false`），不重新选择目标、不产生第二道题；fingerprint 不同返回 409 `request_conflict`。尚未提交且当前 offer 已变化的旧请求由上面的复查与记录锁拒绝。

## 6. C 组验收

| 编号 | 场景 | 结果 | 证据 |
|---|---|---|---|
| C01 | 正常正式出题 | 200，冻结 M1 | `assets/http-tests/specialized-http.txt`（E01） |
| C02/C03 | 生成期间 M1 被删除 / 失去资格 | 不提交 | `server.e52-b1-verification.test.ts` Q06 / E05 |
| C04/C12 | 生成期间切换到 M2（同一会话、两个均合法误区） | 旧 M1 请求 409 `repair_target_changed`，题目 0，当前 offer 为 M2 | `assets/concurrency/concurrency-barriers.txt` |
| C05 | 生成期间课程归档 | 409 `course_mismatch`，题目 0 | 同上 |
| C06 | 实时课程绑定与原始绑定不一致 | 复查拒绝；产品不提供会话跨课程重绑，使用真实可达的课程归档操作验证 | 同上 + `assets/after-fix/repro.txt` R04 |
| C07 | M1 题目先完成再切换 M2 | 保留已提交历史 | `server.e52-b1-verification.test.ts` Q12/A06 |
| C08 | 已完成题目合法重放 | `created: false`，同一 `question_id`，题目数不变 | `assets/http-tests/specialized-http.txt` |
| C09 | 同 `request_id` 不同内容 | 409 `request_conflict` | 同上 |
| C10 | 失败后重新发起合法请求 | 正常恢复 | `server.e52-b1-verification.test.ts` / 定向回归 |
| C11 | 普通出题并发及幂等 | 无回归 | `server.learning-generate.test.ts` |
| C12 | offer 检查与题目提交同一记录锁 | PASS（C04 的确定性屏障 + `commitQuestion` 锁内检查） | `learning/record-store.ts` |

## 7. 修复后对照

```
[R03-offer-switch] {"initial_offer":"rto_fb16…","current_offer_before_release":"rto_3765…",
  "changed":true,"m2_status":200,"revision_before":1,"revision_after":1,
  "response_status":409,"questions":0,"frozen":null}
[R04-course-archive-during-generation] {"archive_status":200,"response_status":409,
  "error":"course_mismatch","questions":0,"frozen":null}
```

`revision` 保持 1（目标切换不推进检查点），但旧请求仍被拒绝——说明保护来自 offer 一致性与记录锁，而非 `expected_revision`。

## 8. 已知限制

- 跨学习者存储与课程存储的竞态窗口未做分布式原子化。
- 产品不提供会话跨课程重绑；C06 通过真实存在的课程归档/写入资格变化验证，未新增危险接口。
- 并发实验全部使用确定性屏障（Provider 暂停 + 释放），未使用固定 sleep 或随机调度。
