# E5.2-B0-Final 验收

日期：2026-12-01
分支：`fix/e52-b0-misconception-identity`
父提交：`58e52d6b0ae3a8c320b8fb75a4d9cbdaeb18abf4`
基准：main `030c0621e509cc26c7cd3ad26fb4bdae7b31e9df`
最终状态：**`PASS_WITH_KNOWN_LIMITATIONS`**
目标状态：**`READY_FOR_E52_B0_FINAL_REVIEW`**

---

## 1. 门禁

| 编号 | 条件 | 结论 | 依据 |
|---|---|---|---|
| B0F-G01 | 基准正确，B0 提交保留 | PASS | `assets/baseline/git-baseline.txt`；main 未动 |
| B0F-G02 | 关联证据使用真实执行会话 | PASS | BF01/BF03；`teaching-entry-agent.test.ts` 真实 AgentSession |
| B0F-G03 | 课程来自持久化绑定，失败即拒绝 | PASS | BF02/BF05/BF06/BF07；`resolveSessionCourse` |
| B0F-G04 | 绑定变化在提交前被复查 | PASS | BF07 `MISCONCEPTION_SESSION_CHANGED`；锁内二次解析 |
| B0F-G05 | 历史来源可追溯 | PASS | `assessMisconceptionProvenance`；F02 四组实验 |
| B0F-G06 | 历史污染阻断、未知不冒充可信 | PASS | `provenance_conflict` 拒绝；`unknown` 记录 trust 级别 |
| B0F-G07 | 新增误区必须自证身份 | PASS | F03 三组；`assertMisconceptionUpdateAllowed` |
| B0F-G08 | 两条解析路径同一标准 | PASS | F04；`hasConsistentMisconceptionIdentity` |
| B0F-G09 | 并发身份变更安全 | PASS | F05 三组；串行化 + 锁内校验 |
| B0F-G10 | 历史记录不被改写 | PASS | B0 L01–L10、R01–R09 继续通过 |
| B0F-G11 | 普通证据无回归 | PASS | BF09；全量通过 |
| B0F-G12 | 测试与构建 | PASS | 定向 29/406；全量 237/2927；tsc + build |
| B0F-G13 | 冻结边界 | PASS | 见 §5 |
| B0F-G14 | 证据与日志可追溯 | PASS | `assets/` 8 类目录 |
| B0F-G15 | 未执行项如实登记 | PASS | §4 |
| B0F-G16 | 可供 B1 复用 | PASS | `resolveMisconceptionById` + `assessMisconceptionProvenance` + 会话解析 |

## 2. 测试

| 项目 | 结果 | 性质 |
|---|---|---|
| 身份纯函数 | 22 / 22（+4） | 本轮新执行 |
| 身份存储 | 39 / 39（+7） | 本轮新执行 |
| Agent 工具链 | 10 / 10（新增） | 本轮新执行 |
| 教学入口（真实 AgentSession） | 1 / 1 | 本轮改造后通过 |
| 定向回归（29 文件） | **406 / 406**，`EXIT=0` | 本轮新执行 |
| 全量 | **237 文件 / 2927 用例 / 2924 通过 / 0 失败 / 3 跳过**，`EXIT=0` | 本轮新执行 |
| 后端 `tsc --noEmit` | 0 错误 | 本轮执行 |
| 前端 `tsc --noEmit` | 0 错误 | 本轮执行 |
| `npm run build` | `BUILD_EXIT=0` | 本轮执行 |

与上一轮相比：+1 测试文件、+21 用例（2906 → 2927）。

## 3. 修复前后对照

| 编号 | 修复前 | 修复后 |
|---|---|---|
| F01 | 未绑定会话可关联课程误区，事件 0→1 | 拒绝 `MISCONCEPTION_SESSION_UNAVAILABLE`，事件 0→0 |
| F02 | 带他概念事件的记录可被关联 | 拒绝 `MISCONCEPTION_PROVENANCE_UNTRUSTED` |
| F03 | 新 legacy ID 可入库 | 拒绝 `MISCONCEPTION_IDENTITY_CONFLICT` |
| F04 | 篡改的 v2 ID 返回 `resolved` | 返回 `identity_conflict` |

原始输出：`assets/before-fix/repro-before.txt`、`assets/after-fix/repro-after.txt`。

## 4. 未执行与已知限制

| 项目 | 状态 | 说明 |
|---|---|---|
| 真实模型教学 | `REAL_MODEL_VALIDATION_NOT_EXECUTED` | Provider 403；未改配置 |
| 正式 B2 误区证据 | 未实现 | 属 E5.2-B1–B3；本轮只建立门禁与可信目标解析 |
| 真实用户历史污染统计 | 未执行 | 不读取真实数据 |
| 多进程并发 | 未构造 | 既有 writer lock 负责 |
| 跨存储事务原子性 | 未声称 | 课程库与学员库两个事务域，只在提交前复查 |
| 未绑定会话的误区关联 | 保守拒绝 | 产品语义变化；普通证据不受影响 |
| 内存会话（无文件） | 不能关联误区 | 无会话身份；真实产品使用文件会话 |
| 归档/暂停/完成课程 | 拒绝新关联 | 与课程生命周期一致 |

## 5. 冻结边界

掌握度/稳定性/证据权重、`active → repairing` 门槛、自动 resolved、推荐优先级、复习资格、B2 题目与评分契约、课程生命周期、AppShell、真实用户数据、模型配置——均未修改。

## 6. 生产代码变更

| 文件 | 变更 |
|---|---|
| `memory/learner/misconception-identity.ts` | 来源追溯、严格身份、新增记录规则、会话错误码 |
| `memory/learner/learner-tools.ts` | 会话解析、服务端课程/会话写入、提交前复查 |
| `memory/learner/profile-store.ts` | `validate(profile, events)` 异步 + 锁内账本 |
| `agent/learning-extension.ts` | 真实绑定解析（文件存在 + in_progress） |
| `server/routes/learner.ts` | 新错误码 409 |
| `agent/teaching-entry-agent.test.ts` | 夹具升级为文件会话 + 课程绑定 |
