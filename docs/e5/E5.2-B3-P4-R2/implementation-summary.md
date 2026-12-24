# E5.2-B3-P4-R2 实现总结

## 范围

本阶段只做 R2 的收尾与缺陷修复：保留方案 A，不改推荐排序、不新增学习状态、不新增持久化层、不降低「两道不同独立正确」的要求。

## 交付的改动

### P01 — 第二次针对性验证的前端入口

- `web/src/react/profile/misconception-copy.ts`
  - 新增 `canContinueRepair(facts)`：只有「`repairing` + 计入项 < 2 + 无关闭建议 + 无完整性冻结 + 策略不是 `off`」时才成立。
  - 纯函数，不派生第二套状态机：计入项来自服务端 evidence summary。
- `web/src/react/profile/MisconceptionCard.tsx`
  - 新增 `onContinueRepair` / `continueRepairBusy` / `continueRepairMessage` 三个可选 props。
  - 新增「继续针对性验证」区块：状态徽标、`已完成 1/2 道独立验证`、`还需要再完成一道不同的针对性验证题`、按钮与失败原因。
  - 没有传入 handler 时不渲染按钮，不会出现点了没有反应的入口。
- `web/src/react/profile/MisconceptionsSection.tsx`
  - 接入 `getRepairContinuation`，按服务端返回的 `action` 分派：
    - `generate`：打开邀请所在会话 → `acceptTeachingOffer` → `intent: "misconception_verification"` + `repair_offer_id` → 生成题目 → 跳转练习页。
    - `resume_question` / `resume_attempt`：只打开原会话，不重新出题、不重复提交作答。
    - `finish_other_question`：明确提示并引导到原会话，不覆盖原题。
    - `session_paused`：说明会话状态，不假装可以继续。
    - `availability: "unavailable"`：按稳定 `reason` 翻译文案，缺省回落到服务端 `message`。
  - 每张卡片独立 `busy` 状态，重复点击被挡住。
- `web/src/i18n/locales/zh-CN.json` / `en.json`：新增 `profile.misconceptions.continuation.*`，含每种 `unavailable.reason` 的文案。
- `web/src/react/shell/shell.css`：新增 `.mla-misconception-continuation`，只用语义 token（`--inno-warning` / `--inno-warning-bg`），light/dark 共用变量。

### P02 — 人工改状态后的旧邀请

- `memory/learner/types.ts`
  - 新增 `MisconceptionRepairCycleIdentity { started_by_seq, manual_edit }`。
  - `MisconceptionRepairTarget` 新增可选 `cycle`（R2 之前写入的 target 没有该字段，保持原行为）。
- `learning/repair-target.ts`
  - 新增 `repairCycleIdentityOf(item)`：从 `diagnosis_state.cycle_started_by_seq`（折叠所有者写入）与 `manual.status.edit`（人工状态戳所有者写入）读取周期身份，不读时钟。
  - 新增 `sameRepairCycle(a, b)`。
  - `resolveRepairTarget` 生成 target 时冻结 `cycle`。
  - `sameRepairTarget` 在双方都有 `cycle` 时比较周期——接受邀请、出题前复核、提交前复核三处都走 `revalidateRepairTarget`，因此自动获得同一规则。
- `server/routes/learner.ts`
  - 续验证查询把「旧周期」判断从「邀请时间 ≤ 周期起点时间」改为「邀请冻结的 `cycle` ≠ 当前 `cycle`」。
  - 不再依赖墙上时钟：时钟偏差、同秒内两次人工修改都不会让旧邀请看起来有效。

### P03 — 策略关闭与归档异常

- `server/session-archive-store.ts`
  - 新增 `readSessionArchiveFlagsStrictAsync`：区分 `ok` / `missing`（首次运行、尚无文件）/ `corrupt`（非法 JSON 或条目不是 boolean）/ `unreadable`（IO 错误）。
  - 仍由该模块（归档状态唯一所有者）读取同一文件，复用 `storage/file-store.ts` 的 `readJsonStrict`；不新增第二份归档状态，不改其他 JSON 的读取行为。
- `server/routes/learner.ts`（续验证查询）
  - `policy === "off"` → `policy_off`，与证据摘要的 `policy` 字段同源。
  - 归档文件 `corrupt` / `unreadable` → `session_unavailable`：未知不等于「未归档」，不宣布可用。
  - 归档文件 `missing` 或 `ok` 时才按条目判断；已归档 → `invitation_unavailable`。
  - 每次请求只读一次归档文件。

### P04 — 类型错误与测试

- `MisconceptionCard.test.tsx` 三处类型错误已修：`onContinueRepair` 成为正式 prop；循环里不再把 `Partial<...>` 当完整记录；`not repairing` 用例同时提供 `item` 与 `summary`（卡片读 `item.status`，服务端两者同源）。
- 新增 `learning/repair-cycle.test.ts`（5 例）与 `server/routes/learner.repair-continuation.test.ts`（9 例）。

### P07 — 调用统计

- `agent/pi-runner.ts`：`side_channel_usage` 日志在「正常完成 / 截断 / 空响应 / 错误 / 主动中止」全部终态都会写入，只记计数不记内容。

## 未改动

- 推荐排序与优先级、诊断策略默认值（仍为 `off`）、两道不同独立正确题目的门槛、`confirm-closure` 的提案身份校验、R1 的关闭建议身份与「暂不确认」行为。
- 未新增平行学习状态或第二份持久化。
