# E5.2-B0 验收

日期：2026-12-01
分支：`fix/e52-b0-misconception-identity`
基准：`030c0621e509cc26c7cd3ad26fb4bdae7b31e9df`（tree `c97bdf272554d8dc4026765ae96cf118097de548`）
最终状态：**`PASS_WITH_KNOWN_LIMITATIONS`**
目标状态：**`READY_FOR_E52_B0_INDEPENDENT_REVIEW`**

---

## 1. 门禁矩阵

| 编号 | 条件 | 结论 | 依据 |
|---|---|---|---|
| B0-G01 | 开发基准正确 | PASS | `assets/baseline/git-baseline.txt`；main 未改 |
| B0-G02 | 统一身份生成与解析 | PASS | `misconception-identity.ts`；无第二套算法 |
| B0-G03 | 跨知识点冲突修复 | PASS | ID02：2 条，各 1 个事件 |
| B0-G04 | 跨课程冲突修复 | PASS | ID03/ID08：课程 B 作用域 1 条 |
| B0-G05 | 有损规范化/截断冲突修复 | PASS | ID04/ID05/ID06：均为 2 条 |
| B0-G06 | 同知识点重复候选去重 | PASS | ID01；L01；L10 |
| B0-G07 | 合法历史 ID 保留 | PASS | L01/L03/L07/R03 |
| B0-G08 | 历史证据引用不破坏 | PASS | L03/R08/R09 |
| B0-G09 | 歧义不自动关联 | PASS | L06/W08/HTTP B0-W08 |
| B0-G10 | 用户/Agent 更新不能跨知识点覆盖 | PASS | W02/W04；HTTP B0-W02 409 且落盘不变 |
| B0-G11 | 非法关联不进账本 | PASS | W04–W08 断言事件数 0 |
| B0-G12 | 权限、课程、会话归属保护 | PASS | W12；W07；`capability-policy.test.ts` |
| B0-G13 | 真实课程查询隔离 | PASS | HTTP B0-C01/C02/C03 |
| B0-G14 | 课程删除不影响其他课程 | PASS | HTTP B0-C04 |
| B0-G15 | 重放与重建身份一致 | PASS | R01–R04、R07–R09 |
| B0-G16 | correction 与人工状态保护 | PASS | R05/R06；A19F/A20-F1–F4 继续通过 |
| B0-G17 | 原缺陷测试转为正确契约 | PASS | `e52-a-final-verification.test.ts` ID01–ID08 |
| B0-G18 | 全量无新增稳定失败 | PASS | 236 文件 / 2906 用例 / 2903 通过 / 0 失败 / 3 跳过 |
| B0-G19 | TypeScript 与构建 | PASS | 前后端 `tsc` 0 错误；`BUILD_EXIT=0` |
| B0-G20 | 冻结范围未被破坏 | PASS | 见 §5 |
| B0-G21 | 日志与证据完整 | PASS | `assets/` 8 类目录 |
| B0-G22 | 可供 B1 复用的目标解析 | PASS | `resolve*` + `assertMisconceptionEvidenceTarget` + HTTP 错误码 |

## 2. 测试

| 项目 | 结果 | 性质 |
|---|---|---|
| 新增身份纯函数 | 18 / 18 | 本轮新执行 |
| 新增存储层 | 32 / 32 | 本轮新执行 |
| 新增 HTTP | 6 / 6 | 本轮新执行 |
| 修订的 E5.2-A-Final 诊断 | 17 / 17 | 本轮重跑 |
| 定向回归（21 文件） | **327 / 327**，`EXIT=0` | 本轮新执行 |
| 全量 | **236 文件 / 2906 用例 / 2903 通过 / 0 失败 / 3 跳过**，`EXIT=0` | 本轮新执行 |
| 后端 `tsc --noEmit` | 0 错误 | 本轮执行 |
| 前端 `tsc --noEmit` | 0 错误 | 本轮执行 |
| `npm run build` | `BUILD_EXIT=0` | 本轮执行 |

与任务预估对比：预估 233 文件 / 2850 用例（未执行），实际 236 / 2906，差值正好是新增 3 个测试文件 / 56 个用例。

跳过 3 个用例为历史既有跳过，本轮未新增跳过、未放宽断言、未删除测试。

## 3. 生产代码变更

| 文件 | 类型 | 说明 |
|---|---|---|
| `memory/learner/misconception-identity.ts` | 新增 | 身份算法、解析、写入守卫、只读诊断 |
| `memory/learner/auto-profile.ts` | 修改 | 候选创建按“概念 + 完整规范化描述”匹配 |
| `memory/learner/profile-store.ts` | 修改 | 事务内 `validate` 钩子；身份错误码透传 |
| `memory/learner/learner-tools.ts` | 修改 | Agent 证据提交前校验 |
| `memory/learner/profile-updater.ts` | 修改 | 批量更新前校验归属与版本化 ID |
| `server/routes/learner.ts` | 修改 | PATCH 歧义/跨概念拒绝；错误码 409 |
| `server/routes/courses.ts` | 修改 | 课程学习者视图加入课程作用域误区 |
| `server/capability-policy.ts` | 修改 | 修复 learner 写路径恒定 403（既有缺陷） |

未修改：掌握度/稳定性/证据权重/推荐/复习资格/B2 状态机/`Misconception` 结构/账本格式。

## 4. 真实 HTTP 验收

见 `identity-security-validation.md` §4：合法更新 200、跨概念 409、歧义 409、`?concept_id=` 消歧 200、课程 A/B 读取互不包含、课程删除后 B 的记录与证据保留、未归类不进入课程视图。

## 5. 冻结边界

| 冻结项 | 状态 |
|---|---|
| 掌握度、稳定性、可提取性 | 未改 |
| 知识状态阈值、证据权重 | 未改 |
| `active → repairing` 质量门槛、自动 `resolved` | 未改 |
| 正式题目请求契约、生成/评分 | 未改 |
| B2 状态机、复习资格 | 未改 |
| 推荐优先级、`repairing` 专项推荐 | 未改 |
| 学习计划、课程生命周期、AppShell | 未改 |
| 真实用户数据、模型配置 | 未读取/未改 |

## 6. 已知限制

| 限制 | 类型 | 说明 |
|---|---|---|
| 历史真实画像中的冲突数量未知 | 数据 | 不读取真实用户数据，无法统计已有归并记录 |
| 历史归并不自动拆分 | 产品设计 | 只阻止继续污染；拆分需人工确认，留待后续 |
| 语义相似误区不归并 | 产品设计 | 本阶段只做工程身份 |
| 自动误区识别仍来自模型候选 | 既有设计 | 不要求正式作答证据，E5.2-B 再收紧 |
| A20-F5 掌握度重建 | 独立缺陷 | 无账本来源的 derived 掌握度会被重写；与身份无关，未在本轮修 |
| 真实模型 | 环境 | `REAL_MODEL_VALIDATION_NOT_EXECUTED`（403） |
| Agent 证据无 `course_id` | 契约 | 结构上无法伪造课程；带课程的 B2 路径由 W07 覆盖 |
| `update_learner_profile` 工具 | 历史 | 未在能力白名单（模型不可调用），但仍做了更新校验 |

## 7. 下一阶段可用能力

```ts
createMisconceptionId(conceptId, description)
resolveMisconceptionByDescription(profile, conceptId, description)
resolveMisconceptionById(profile, id, conceptId?)
assertMisconceptionEvidenceTarget(profile, evidence)
assertMisconceptionUpdateAllowed(existing, incoming)
findMisconceptionIdentityIssues(profile)   // 只读诊断
```

E5.2-B1 可以直接把 `resolveMisconceptionById` 作为“服务端权威目标”的解析入口，不需要再实现一套身份层。

---

## 8. 后续补正（E5.2-B0-Final，2026-12-01）

独立审查提出的 F01–F05 已在本分支修复并验收：

- F01：Agent 关联证据的课程来自真实执行会话 + 持久化绑定，未绑定/不可读/课程非进行中一律拒绝；
- F02：历史来源按账本追溯，跨概念引用阻断，未知来源不冒充可信；
- F03：新增误区必须使用版本化身份；
- F04：按 ID 与按描述解析采用同一内容一致性标准；
- F05：补齐身份变更并发实验。

测试：定向 29 文件 / 406 用例；全量 237 文件 / 2927 用例 / 2924 通过 / 0 失败 / 3 跳过。
详见 `docs/e5/E5.2-B0-Final/acceptance.md`。本文件原结论保留。
