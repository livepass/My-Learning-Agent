# E5.2-B1-Final 独立验收总结

## 判定

```text
E52_B1_FINAL_CORE_NOT_PASS
NOT_READY_FOR_MERGE
```

原因：**F03 存在一个可确定复现的核心缺陷**——题目生成期间归档会话，旧请求仍以 200 提交题目。其余 F01、F02、F04 的核心行为通过独立验证。

## 审查对象

| 项 | 值 |
|---|---|
| 候选 Commit | `c6cf7443809339c064d339fde27de2d678df169d` |
| 候选 Tree | `53f723eda9afbdc5cda056cbb920ada1753a15b6` |
| 父提交 | `465637e97af5aa1187d8290f91d8d17f28158f08` |
| 远程开发分支 | `c6cf744`（与本地一致） |
| 远程 main | `b9f81d82d78829131871ca368b25a4ce304cfa27` |
| main Tree | `53f723eda9afbdc5cda056cbb920ada1753a15b6` |

**重要事实**：main 已从封存基准 `6ee663d` 前进到 `b9f81d8`。`b9f81d8` 是 PR #32 的 merge commit，父提交为 `6ee663d` 与 `c6cf744`；候选分支已是 main 的祖先，main tree 与候选 tree 完全相同。即 B1-Final 内容已经被合并进 main，并非本轮 AI 操作，也不是 git 直接推送。PR 授权记录无法通过未认证的 `gh` 核实，需要用户确认；由于存在核心缺陷，main 当前包含该缺陷。

## 四项核心问题

| 问题 | 原始风险 | 实际修复机制 | 独立验收证据 | 结论 |
|---|---|---|---|---|
| F01 | 历史首条引用获得正式资格 | `authoritative_proof` + `require_trusted` 门禁；历史首条引用保留兼容分类但不放行 | A01–A10 独立脚本，全部符合预期；A01 formal `provenance_unknown`，A02 `trusted` | **PASS** |
| F02 | 教学目标与邀请缺少服务端连续性 | `pending_teaching_target` → `confirmTurnPersistence` → `teaching_offer`；GET/POST 只回显 handle；同知识点替换拒绝 | V0–V3、V5–V9 通过真实 HTTP；V4 跨会话被拒（产品共用会话，见限制） | **PASS（有产品约束）** |
| F03 | 异步生成后复查不足 | 生成后复查 record/offer/课程/profile；`commitQuestion(expectedRepairOfferId)` 同锁检查 | C01/C02/C04/C05/C08/C09/C10 通过；**C03 失败** | **FAIL** |
| F04 | 误区未进入实际生成器 | `## 本次针对性验证` 条件块；服务端目标进入真实 Provider 输入 | Q0/Q1/Q2 输入对照；QModel 注入 422、文本提及不改冻结目标 | **PASS** |

## 核心缺陷（F03 / C03）

### 现象

使用确定性 Provider 屏障，在 M1 题目生成暂停期间，通过真实生产入口归档当前会话，再释放生成：

```json
"C03": {
  "archive": 200,
  "status": 200,
  "error": null,
  "questions": 1,
  "control": {
    "archive": 200,
    "new_request_status": 409,
    "new_request_error": "session_archived",
    "questions": 0
  }
}
```

- 同一归档状态下，**新**出题请求被 409 `session_archived` 拒绝（写入资格确实已失效）；
- 生成中的**旧**请求却以 200 提交，学习记录新增 1 道题。

### 代码位置

`apps/learning-agent/src/server/routes/sessions.ts` 的生成后回调 `revalidateRepairTarget`（候选提交中约 1252–1310 行）重新检查了：

- 实时 `learningRecordStore.get()` 的 `pending_repair_target` / `teaching_offer`；
- `resolveCourseContext()` 的课程绑定与 `liveWritable`；
- 重新加载的 profile/events 与 B0 权威入口。

但没有检查会话自身的归档状态。正常 gate 使用的 `refusesReadOnlySessionWrite()`（同文件约 238 行）会调用 `isSessionManuallyArchived(ctx.dataDir, sessionId)`，生成后的复查没有复用该判定。

`commitQuestion()` 的 `sessionExists` 只检查文件存在；归档不删除会话文件，因此同锁检查也放行。

### 业务影响

归档会话按产品规则是"仅供查看，不允许任何学习写入"。该缺陷允许一个在归档前发起、归档后完成的模型请求写入正式题目，产生与当前写入资格不一致的业务记录，属于本轮 F03 明确要求消除的异步窗口。

### 最小修复建议

1. 在 `revalidateRepairTarget` 回调中、课程检查之前（或之后）增加：
   ```ts
   if (isSessionManuallyArchived(ctx.dataDir, basename(sessionPath))) {
     return { ok: false, code: "session_archived", message: "会话已归档，本次题目未提交。" };
   }
   ```
2. 若希望把检查放进同一记录写入边界，可给 `commitQuestion` 增加 `sessionWritable?: () => boolean`，在 `runExclusive` 内调用；归档标记不在学习记录内，仍属跨存储读取，但至少与 `expectedRepairOfferId` 同批检查。
3. 补一条真实 HTTP 用例：生成暂停 → `POST /api/sessions/:id/archive` → 释放 → 409，`questions` 不增；并加"归档后新请求 409 `session_archived`"的对照断言。
4. 重新跑 C03、C02、C01、C04、C05 与全量回归。

## 其他审查发现（非核心阻塞，但需登记）

1. **修复前证据版本不匹配**：`e52-b1f-repro.test.ts` 只存在于 `c6cf744`，当前版本使用 F02 的 `teaching_offer_id` 契约；`assets/before-fix/repro.txt` 的 `R02-client-switch` 等输出与当前文件不同，说明 before-fix 来自一个未保留的旧版脚本。日志未记录 Commit。审查已用独立脚本在父提交 `465637e` 上重新复现 R01–R05，五项风险均确认存在（`assets/reproduction/baseline-results.json`），因此风险结论有效，但研发"同一脚本前后对照"的证据链不成立。
2. **C 编号与本轮任务书不一致**：研发文档沿用 B1 的 C01–C12，把本轮 T05 的 C03（会话写入资格失效）映射为"M1 被删除/失去资格"，导致该场景既无测试也未实现复查。这直接造成核心缺陷未被研发阶段发现。
3. **V4 跨会话交接**：当前实现要求 `teaching_offer.teaching_session_id === 当前会话`，跨会话一律 409。产品实际路径（LearnPage → PracticePage）共用同一会话，浏览器 S2 验证了该路径；"跨会话转移邀请"未实现，登记为限制 L12。若产品要求跨会话，则 G09 需要重新判定。
4. **main 已合并**：PR #32 已把候选提交合并进 main。由于存在核心缺陷，当前 main 不应被视为可封存版本；修复后需要新的提交与重新验收，不能仅以"已在 main"作为通过依据。

## 证据索引

```text
assets/git/remote-state.txt                     远程/本地基准
assets/reproduction/f01-results.json            A01–A10
assets/reproduction/baseline-results.json       父提交 R01–R05 独立复现
assets/reproduction/http-results.json           V/Q/C 独立 HTTP 结果（含 C03 对照）
assets/reproduction/http-run.stderr.txt         运行日志
assets/browser/browser-run.txt                  浏览器 8/8
assets/tests/full-suite-review.txt              独立全量回归
assets/typecheck/*.txt                          前后端 tsc
assets/build/build-review.txt                   生产构建
```

完整门禁矩阵见 `acceptance-matrix.md`，修复与合并建议见 `merge-readiness.md`。
