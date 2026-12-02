# E5.2-B0-Closure：最终审查

## 1. Git 基准

| 项 | 值 |
| --- | --- |
| 开发分支 | `fix/e52-b0-misconception-identity` |
| 父提交 | `acfdf84d6b575807bd0bff600d49071dffdf06f5` |
| 父提交 Tree | `bc12e65f3536d2c1f9ec502066ad3c56c76dcfd5` |
| 远程 main | `030c0621e509cc26c7cd3ad26fb4bdae7b31e9df`（Tree `c97bdf272554d8dc4026765ae96cf118097de548`） |
| 远程开发分支 | `acfdf84d6b575807bd0bff600d49071dffdf06f5`（与父提交一致） |

远程基准与任务书一致。**偏差记录**：本地 `main` 落后远程 4 个提交（缺少 PR #27–#30，
本地为 `19e16e4`，Tree `811e824`），无分叉、无本地独有提交、工作区干净。
本轮只在开发分支上工作，未触碰 `main`，未强推，未创建 PR。

## 2. 修复前复现结论（R01–R06）

复现脚本使用真实生产函数与隔离数据目录（`mkdtemp`），日志见
`assets/baseline/`（父提交）与 `assets/after-fix/`（修复后）。

| 编号 | 修复前 | 修复后 | 结论 |
| --- | --- | --- | --- |
| R01 | 按描述 `ambiguous`，按 ID 两条都 `resolved`；两条记录各写入 1 条证据（账本 +2） | 按 ID 解析仍 `resolved`（历史读取），但权威门禁 `MISCONCEPTION_AMBIGUOUS`，账本 +0，两条 `evidence_ids` 仍为空 | 已修复 |
| R02 | `updateProfile` 接受同描述 v2，记录数 2，描述解析转为 `ambiguous` | 拒绝（`MISCONCEPTION_AMBIGUOUS`），记录数 1，描述解析 `resolved`，`profile.version` 未增长 | 已修复 |
| R03 | 无 `misconception_id` 的同知识点证据被计为可信来源（`trusted`） | `provenance_unknown`，引用分类 `unverified` | 已修复 |
| R04 | 来源追溯读原始事件结果，未接入有效证据视图 | 引用携带 `effective_result=unknown` / `corrected=true`；历史归属 `concept_id`/`misconception_id` 不变；误区状态仍被 correction 回退为 `active` | 已修复（视图接入） |
| R05 | 尾随空格的 ID 被接受并持久化，之后无法被任何请求解析；前导空格的知识点被接受，解析为 `ownership_mismatch` | 两者均以 `MISCONCEPTION_INVALID` 拒绝；描述内部空白/NFC 仍正常（`NOT_REPRODUCED_WITH_EVIDENCE`，未改代码） | 已修复（身份字段）+ 部分排除 |
| R06 | 未知来源记录经 Agent `allow_unknown` 关联后变 `trusted`，`require_trusted` 放行 | 关联仍被允许，但重新评估仍为 `provenance_unknown`，`require_trusted` 拒绝 | 已修复 |

## 3. 实际生产代码变更

| 文件 | 变更 |
| --- | --- |
| `memory/learner/misconception-identity.ts` | 新增 `resolveTrustedMisconceptionTarget` / `assertTrustedMisconceptionTarget`（唯一权威入口）；`assessMisconceptionProvenance` 重写引用分类（`origin`/`proof`/`asserted`/`effective_result`）并接入 `buildEffectiveEvidence`；`assertMisconceptionEvidenceTarget` 改为委托权威入口；`assertMisconceptionUpdateAllowed` 增加身份字段规范化校验与整批碰撞检查；新增 `mergeMisconceptionRecords`；`findMisconceptionIdentityIssues` 增加 `same_concept_shared_description`；新增 3 个错误码 |
| `memory/learner/profile-updater.ts` | 误区合并改用 `mergeMisconceptionRecords`，先校验后赋值（整批原子） |
| `memory/learner/learner-tools.ts` | `record_learning_evidence` 的提交前门禁改调 `assertTrustedMisconceptionTarget`（带服务端课程与会话） |
| `memory/learner/corrections.ts` | `buildEffectiveEvidence` 入参放宽为可无 `seq` 的事件数组（按数组顺序排序），供来源追溯复用 |
| `memory/learner/projection.ts` | `resetDerivedKnowledgeState` 保留 `course_id`（归属是来源，不是可重算的派生数值） |
| `memory/learner/profile-store.ts` | 新增 3 个公开错误码 |
| `server/routes/learner.ts` | 新增错误码映射为 409 冲突 |

测试变更：

- 新增 `misconception-trusted-target.test.ts`（29 例）与 `misconception-write-guard.test.ts`（11 例）；
- `misconception-identity.store.test.ts`：5 处既有断言补充 `course_id`（T14 收紧后的契约），断言意图不变；
- `server.e52-b0-identity.test.ts`：新增 1 例 HTTP 身份写入面验证（7 例）。

## 4. 未修改的范围

掌握度/稳定性/可提取性算法、证据权重、状态判定阈值、`active → repairing` 门槛、自动 `resolved`、
B2 作答状态机、题目生成与评分、推荐优先级、复习资格、学习计划、调度、AppShell、Provider 配置、
真实用户数据：**均未触碰**。`A20-F5`（无账本 derived 掌握度重建）继续登记，未处理。
未引入语义相似度模型、误区自动合并算法、新误区状态、新数据库架构、第三方依赖或跨存储事务系统。

## 5. 已知限制

1. **跨存储原子性**：课程库与学习者库不同事务域。提交前复查缩小了窗口，但不构成跨存储原子性；
   「复查通过 → 追加账本」之间仍有极短窗口（见 `concurrency-validation.md` 第 6 节）。
2. **课程归属无法追溯**：由讲解期候选事件创建、其后没有课程绑定证据的知识点，其误区目标可以继续记录关联，
   但拿不到 `trusted`（`course_unverified`）。本轮不新增课程再归属机制（E4.1a 禁止追溯归属）。
3. **历史脏身份不自动修复**：修复前写入的「ID/知识点带首尾空白」记录不会被重命名，
   针对它们的规范化请求会被拒绝（需人工修复）；同类同描述歧义不会被合并或拆分，只被诊断并阻断。
4. **正式关联证据尚无生产来源**：`learning/evidence-adapter.ts` 当前不写 `misconception_id`，
   `evidence` 分类是为 B1/B3 预留的权威形状（P05 为契约级验证）。
5. 真实模型 Provider 验证、真实用户历史污染统计、多进程压力测试未执行。
6. E5.2-D 教育学误区诊断可信度未实现：本轮只保证「身份/归属/来源」可信，不保证教学判断正确。
