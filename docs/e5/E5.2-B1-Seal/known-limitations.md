# 封存核查 — 已知限制

| 编号 | 限制 | 当前状态 | 影响 B1 核心链 | 影响封存 | 后续阶段 |
|---|---|---|---|---|---|
| L01 | 跨存储完整原子事务 | 未实现 | 否 | 否（C03 不是该问题） | 后续架构 |
| L02 | 多进程压力测试 | 未执行 | 否 | 否 | 后续 |
| L03 | 历史来源自动迁移 | 未实现；保守降级 | 否 | 否 | 数据治理 |
| L04 | 历史脏身份自动修复 | 未实现 | 否 | 否 | 后续 |
| L05 | 历史污染统计 | 未执行 | 否 | 否 | 后续 |
| L06 | 真实大模型教学有效性 | 未验证（fixture） | 否 | 否 | B2/后续 |
| L07 | A20-F5 重建数值变化 | 既有缺陷 | 否 | 否 | 后续 |
| L08 | 历史测试稳定性 | answer-service 全量高并发超时；单文件两次 34/34 | 否 | 否 | 测试治理 |
| L09 | B2 诊断评分 | 未实现 | 否 | 否 | E5.2-B2 |
| L10 | B3 正式误区证据 | 未实现；作答未写修复证据 | 否 | 否 | E5.2-B3 |
| L11 | 自动 resolved | 未实现 | 否 | 否 | E5.2-C |
| L12 | 跨会话邀请转移 | 未实现；要求 `teaching_session_id` 相同 | 部分（若产品要求） | 需用户确认 | B1 修复或后续 |
| L13 | 修复前日志版本未绑定 | before-fix 来自未保留旧脚本；已用父提交独立复现补足 | 否 | 否 | 证据规范 |
| **L14** | **C03 会话归档异步写入** | **main 仍复现：旧请求 200、1 题；新请求 409** | **是** | **是，阻塞封存** | **B1 修复** |
| L15 | 非 stream 无显式持久化确认 | 依赖 `runPromptInSession` 写失败抛错；N03 只读文件 500/无邀请 | 否（实测通过） | 否 | 后续加固 |

## L14 说明

`server/routes/sessions.ts` 的生成后复查 `revalidateRepairTarget` 未检查 `isSessionManuallyArchived`；`record-store.ts` 的 `commitQuestion` 只检查 `sessionExists()`（归档不删文件）。正常 gate 已能读取归档标记，因此这不是跨存储事务限制，而是复查遗漏。

## L15 说明

非 stream `/api/chat` 在 `runPromptInSession` 返回后直接 `completeTeachingTarget`，没有 stream 路径的 `persistence.persisted` 显式确认。实测 session 文件只读会让 `runPromptInSession` 抛 `EPERM`，进入 catch → abandon，未产生虚假邀请。若未来 runtime 改为吞掉写错误，需要补显式确认。
