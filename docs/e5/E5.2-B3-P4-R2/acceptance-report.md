# E5.2-B3-P4-R2 验收报告

## 结论：**PARTIAL**

- 工程项通过：前后端 TypeScript、定向与相关回归测试、生产构建。
- 独立复核提出的 F01–F04 已修复，并有自动化测试覆盖。
- 本阶段**未**执行「真实浏览器 + 模拟模型」的完整界面验收（P05），也**未**执行真实模型验收（预算为 0）。

PARTIAL 的原因只有两条：界面级浏览器验收未在本阶段执行；真实模型验收按任务要求留到 E5.3-C。工程与 HTTP 层闭环均已通过。

---

## 1. 基线

- 分支：`fix/e52-b3-p4-r2-second-verification`
- 基线提交：`06be5bd`
- 本阶段提交：`fix(learning): complete repair continuation and guard stale verification writes`

## 2. F01 归档元数据损坏时的写入一致性

**独立复核结论**：归档文件损坏后，`GET repair-continuation` 返回 `session_unavailable`，但直接接受已有邀请仍 200，随后生成第二道正式验证题仍 200。

**修复**：

- `server/session-archive-store.ts` 新增 `readSessionArchiveStateAsync`，返回三值 `archived | writable | unknown`；读取复用 `storage/file-store.ts` 的 `readJsonStrict`，仍由归档状态所有者读同一文件。
- `server/routes/sessions.ts` 的 `refusesReadOnlySessionWrite` 改为三值判断：`unknown` → 503 `session_unavailable`，覆盖 init / pause / resume / 接受邀请 / 出题 / 作答 / 落库。
- 出题提交路径的 `sessionWritable` 改为「只有 `writable` 才允许提交」。
- 归档文件缺失（首次运行）仍判为 `writable`。

**失败后无副作用**：拒绝发生在解析请求体与调用模型之前；不新增题目、不增加独立正确计数、不写学习证据。

**测试**：`server/session-archive-store.test.ts` 新增 4 例；`server/routes/learner.repair-continuation.test.ts` G03 断言损坏文件不返回可用邀请。

## 3. F02 历史教学邀请跨周期

**独立复核结论**：带 `cycle` 的邀请在人工修改后正确拒绝；没有 `cycle` 的历史邀请，在人工改 `active` 再改 `repairing` 之后仍可查询为 `available` 并被接受。

**修复**：

- `learning/repair-target.ts` 抽出并导出 `frozenCycleMatchesCurrent(live, frozen)`：
  - 双方都有 cycle → 比较 `started_by_seq` 与 `manual_edit`；
  - 只有 live 有 cycle → 拒绝；
  - 双方都没有（历史邀请 + 从未重启的记录）→ 允许；
  - 历史邀请 + 记录已重启 → 拒绝。
- `sameRepairTarget` 用它替换原来「双方都有 cycle 才比较」的写法，因此接受邀请、出题前复核、提交前复核三处自动同源。
- `server/routes/learner.ts` 的续验证查询改用同一函数，读取侧与写入侧不再各说各话。
- **不修改任何历史证据、历史题目或历史邀请本身**，只是不再把它们当作当前周期的授权。

**测试**：`learner.repair-continuation.test.ts` G10（历史邀请未重启可用、重启后 `invitation_stale_cycle`）、G11（带 cycle 的邀请人工修改后拒绝）、G09（直接 POST 旧句柄被 `revalidateRepairTarget` 拒绝）。

## 4. F03 针对性验证练习页面刷新恢复

**修复**：

- 新增 `web/src/utils/verification-intent.ts`：`intent=verification_resume`，只认安全 session id。
- `web/src/react/shell/navigation.ts` 新增 `verificationResume` 选项；URL 只写 `page=practice&intent=verification_resume&session=<id>`，**不含**教学邀请、题目 id 或学习者答案。
- `syncSessionFromLocation` 把它视为深链接，刷新时重新打开原会话。
- `MisconceptionsSection` 的三处跳转都带上该 intent。
- 题目与评分从该会话的学习记录回读：刷新不重新出题、不重复评分、不写证据。普通练习与已关闭误区复核的入口不变。

**测试**：`navigation.test.ts` 新增 3 例（写入、刷新恢复、非法 session 不恢复）。

## 5. F04 缺失证据摘要时的卡片入口

**修复**：`MisconceptionFacts` 新增 `evidenceKnown`；卡片按「summary 存在且 misconception_id / concept_id 与本记录一致」计算；`canContinueRepair` 在 `evidenceKnown === false` 时返回 false。

**测试**：`MisconceptionCard.test.tsx` 新增 2 例（无摘要、摘要属于另一条记录），并断言显示「暂时无法读取」。

## 6. 执行与未执行

| 项目 | 状态 | 说明 |
| --- | --- | --- |
| 前后端 TypeScript | PASS | 见 `engineering-validation.md` |
| 定向与相关回归测试 | PASS | 170 例 / 12 文件 |
| `npm run build` | PASS | 见 `engineering-validation.md` |
| HTTP 集成闭环 | PASS | `server.e52-b3p4-user-loop.test.ts` 11 例 |
| 真实浏览器确定性验收（P05） | NOT_RUN | 本阶段未执行截图级界面验收 |
| 真实模型验收（P06） | NOT_RUN | 预算 0，任务禁止调用真实 API |
| Windows 安装验收 | NOT_RUN | 属 E5.3-A |

## 7. 通过条件对照

| 条件 | 结论 |
| --- | --- |
| 方案 A 通过正常用户界面完成 | PARTIAL（HTTP 与组件层通过，浏览器层未验收） |
| 第二次针对性验证可达 | PASS |
| 刷新及重启后可以恢复 | PASS（导航层）；浏览器层未验收 |
| 未完成题目和作答不会被重复生成 | PASS |
| 人工状态重置后旧邀请失效 | PASS |
| 归档异常和策略关闭得到正确处理 | PASS |
| 两道不同独立正确后可以确认修复 | PASS |
| 前后端 TypeScript | PASS |
| 新增测试与相关回归 | PASS |
| 全量测试无新增失败 | PASS（3 个 Web 渲染用例满载并发下偶发超时，单跑通过） |
| `npm run build` | PASS |
| 验收方法及调用统计准备 | PASS |
| 真实模型调用次数为 0 | PASS |
| 正式文档与 Git 提交 | PASS |
