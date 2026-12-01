# HTTP 证据说明

本轮审查未起真实 HTTP 服务。原因：

- E5.2-A 只审查现有机制，不新增/修改接口；
- G0 的“正式 B2 路径”可以直接调用 `buildEvidenceFromAssessment`（正式证据的唯一构造点），无需 HTTP 即可观察字段与状态；
- 服务端出题/证据接口没有误区字段，HTTP 层无法提供比源码更进一步的证据；
- 现有 `server.e51-r1-action-gate.test.ts` 与 `server.e51-r2-final-semantic.test.ts` 已覆盖行动门禁与语义身份，已在 `../test-logs/targeted.log` 中执行。

如后续需要 HTTP 级验证（E5.2-B 新增字段后），应新建隔离服务 + 模拟 Provider，断言请求体、响应体与持久化证据中的 `misconception_id`。
