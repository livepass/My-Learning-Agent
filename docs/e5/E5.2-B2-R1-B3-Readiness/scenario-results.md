# 场景验证、风险回放与策略指标

> 数据：`assets/scenario-results.json`（35 个合成场景）、`assets/policy-metrics.json`、`assets/risk-replay.json`。测试：`scripts/e52-b3-readiness/__tests__/readiness.test.ts`（34 用例）。

## 1. 约束先于结果固定

每个场景在运行任何策略前先写下约束，策略结果不能反过来改写预期。全部 35 个场景 × 5 个策略 = 175 次运行，**非豁免约束违反 0 次**。P1 是显式豁免的对照组——它存在就是为了展示「单次正确即关闭」会破坏哪些约束。

## 2. 五策略总览

| 策略 | 规则 | 能关闭 | 主要风险 |
|---|---|---|---|
| P0-current | B2 隔离，诊断不改状态 | 否 | 永远无法自动修复 |
| P0-linked | 诊断作为普通链接证据，走生产函数 | 否（生产函数到不了 resolved） | 无关错误会把 resolved 拉回 repairing |
| P1 | 一次独立正确即关闭 | 是 | 5 个场景错误关闭 |
| **P2** | 两次不同题目独立正确 | 是 | 两次**错误**的独立正确仍会关闭（I20） |
| P3 | P2 + 可信迁移 | 否（无迁移源） | 当前不可生产 |

35 个场景的终态分布：

| 策略 | active | repairing | resolved | stale |
|---|---:|---:|---:|---:|
| P0-current | 32 | 0 | 2 | 1 |
| P0-linked | 12 | 22 | 1 | 0 |
| P1 | 10 | 2 | 23 | 0 |
| P2 | 10 | 13 | 12 | 0 |
| P3 | 10 | 24 | 1 | 0 |

## 3. 关键场景

| 场景 | 内容 | P0-current | P0-linked | P1 | **P2** | P3 |
|---|---|---|---|---|---|---|
| I01 | 单次独立正确 | active | repairing | resolved ❌ | **repairing** | repairing |
| I02 | 明确误区后提示正确 | active | active | repairing | **repairing** | repairing |
| I03 | 查看完整答案后正确 | active | active | repairing | **repairing** | repairing |
| I04 | 同一题重复正确 | active | repairing | resolved ❌ | **repairing** | repairing |
| I05 | 两道不同题独立正确 | active | repairing | resolved | **resolved** | repairing |
| I08 | 缺提示记录 | active | active | active | **active** | active |
| I11 | 普通正确但明确存在目标误区 | active | active | active | **active** | active |
| I16 | 正-负-正 | active | repairing | resolved ❌ | **repairing** | repairing |
| I20 | 两次同类型假阳性 | active | repairing | resolved | **resolved** ⚠ | repairing |
| I31 | 不同课程的相同知识点 | active | active | active | **active** | active |
| I32 | 已修复后无关知识错误 | resolved | resolved | resolved | **resolved** | resolved |
| I33 | 已修复后可信目标误区证据 | resolved | **active** | active | **active** | active |

❌ = P1 违反安全约束（显式豁免）。⚠ = P2 的残留风险，见 §4。

## 4. P2 的残留风险（不粉饰）

**I20 证明：两次「错误的正向观察」只要落在不同题目上，P2 就会关闭误区。** 这是反复验证无法消除的风险——它不依赖证据数量，只依赖模型判断质量。

构造方式：两次 `correct_understanding`、无提示、不同题目、无负证据。机器的每一步都是对的：资格通过、两次独立、不同题、无反向证据。**错的是输入本身。**

对策只能来自 B2 侧（提高单次观察质量）或人工复核，不能靠状态机。任务书要求「如实展示多次验证仍可能存在的局限」，即此。

**I07 的类似问题**：两道题 ID 不同但内容相同，机器会当成两次独立观察。当前没有任何字段能识别「同源题目」。

## 5. 指标（阶段 K）

分母：35 个合成场景。数据类型：**合成**，不是真实学习效果。

| 指标 | P0-current | P0-linked | P1 | **P2** | P3 |
|---|---:|---:|---:|---:|---:|
| 约束违反 | 0 | 0 | 0（豁免） | **0** | 0 |
| 单次正确导致关闭 | 0 | 0 | **5** | **0** | 0 |
| 提示/答案揭示导致关闭 | 0 | 0 | 0 | **0** | 0 |
| 存在负证据仍关闭 | 0 | 0 | **1** | **0** | 0 |
| 无关错误导致重新激活 | 0 | 0 | 0 | **0** | 0 |
| 合格修复序列成功关闭 | 0 | 0 | 2 | **2** | 0 |
| 合格修复序列无法关闭 | 2 | 2 | 0 | **0** | 2 |
| 平均关闭所需观察数 | — | — | 1.86 | **2.09** | — |
| 重放确定性 | ✓ | ✓ | ✓ | ✓ | ✓ |

**安全性与可用性同时报告**：P0 系列安全但不可用（永不关闭）；P1 可用但不安全（5 次错误关闭）；P2 在两者之间取得可接受的平衡（0 次安全违反，2/2 合格序列关闭）。

**字段覆盖率**（`policy-metrics.json`）：

| 字段 | 归档 | 生产 |
|---|---|---|
| learner_id | ✗ | ✓ |
| course_id | ✗ | ✓ |
| concept_id | ✓ | ✓ |
| misconception_id | ✓ | ✓ |
| attempt_id | ✗ | ✓ |
| hint_level / answer_revealed | ✗ | ✓ |
| answer_sha256 | ✗ | ✓ |
| transfer evidence | ✗ | **✗** |
| question_version | ✓ | ✓ |
| evidence revocation | ✗ | ✓ |

生产 9/10 可用；缺的正是迁移证据。归档只有 4/10，因此**不能用归档做纵向回放**。

## 6. 真实错误回放（阶段 J）

### 6.1 真实与合成的严格区分

| 项 | 来源 | 状态 |
|---|---|---|
| verdict、misconception_id、question_id、gold | 归档正式运行 | **真实** |
| learner_id、course、hint 快照、作答顺序、历史 | 归档中不存在 | **未知** |
| 多步序列 | 人工构造 | **合成** |

归档 48 条样本**不是**同一学习者的时间线：没有作答时间、没有学习者身份、没有前后关系。把它们拼成轨迹就是编造证据。

### 6.2 J01：真实单次错误 × 四种初始状态

两条高风险假阳性（`M_PY_01-Q_PY_02-A03`、`M_PR_01-Q_PR_02-A03`）在归档中**没有提示快照**，因此按资格规则归为 `insufficient`：

| 样本 | 初始 active | repairing | resolved | stale |
|---|---|---|---|---|
| 两条假阳性 | 全部不变 | 全部不变 | 全部不变 | 全部不变 |

**这是诚实的结论**：不知道是否独立作答，就不能当作修复证据。如果假设它们是独立作答（**合成假设**，J01b）：

| 样本 | P0-current | P0-linked | P1 | **P2** | P3 |
|---|---|---|---|---|---|
| 两条假阳性 + `M_PY_01-Q_PY_01-A03` | active | repairing | **resolved** | repairing | repairing |

P2 不会因为单次假阳性关闭——需要第二次。

### 6.3 J02：真实错误作为合成序列中的一步

序列：合成独立正确 A → 真实错误 → 合成独立正确 B。

| 真实步骤 | 模式 | P0-current | P0-linked | P1 | **P2** | P3 |
|---|---|---|---|---|---|---|
| 假阳性（提示未知→不足） | cumulative | active | repairing | resolved | **resolved** | repairing |
| 同上 | reset | active | repairing | resolved | **resolved** | repairing |
| 同上 | cycle | active | repairing | resolved | **resolved** | repairing |
| 真实**负证据**（`M_EN_01-Q_EN_02-A03`） | cumulative | active | repairing | resolved | **resolved** | repairing |
| 同上 | reset | active | repairing | resolved | **repairing** | repairing |
| 同上 | cycle | active | repairing | resolved | **repairing** | repairing |

**关键对比**：真实负证据在 `cumulative` 模式下被忽略，P2 仍然关闭（错误）；在 `reset`/`cycle` 模式下周期重启，P2 不关闭（正确）。这直接支持选择 `cycle`。

### 6.4 J03：两条真实假阳性能否构成 P2 序列？

**不能。** 它们指向**不同误区**（M_PY_01 与 M_PR_01）。把它们配成一对就是跨误区关联——E04 明令禁止的缺陷。归档无法提供「同一误区的两次真实观察」，因此**任何 P2 序列都只能是合成的**。

## 7. 工程一致性（第三组场景）

| 场景 | 内容 | P2 结果 | 说明 |
|---|---|---|---|
| I21 | 同一 attempt 重复提交 | repairing | 资格按 attempt 去重 |
| I22 | 同一事件重放 | resolved | 重放不影响终态 |
| I23 | 先写事件后中断 | repairing | 单条事件不关闭 |
| I24 | 恢复后再次提交 | repairing | 同题重复不算新观察 |
| I25 | 历史事件乱序 | active | 乱序的负证据仍阻止关闭 |
| I26 | 手动状态覆盖旧证据 | resolved | 生产 `manual.at_seq` 规则保证（`linked-counterfactual.json`） |
| I27 | 已撤销关键证据 | repairing | 撤销的正向不计入 |
| I28 | 画像完全重建 | resolved | 重放确定性 |
| I29 | 同一知识点两个误区 | resolved | 只动目标误区（兄弟保持不变，已测） |
| I30 | 不同学习者相似题目 | resolved | 资格按 learner 隔离 |
| I31 | 不同课程相同知识点 | active | 课程不匹配即拒绝 |
| I32 | 已修复后无关知识错误 | resolved | 不重新激活 |
| I33 | 已修复后可信目标误区 | active | 重新激活 |
| I34 | stale 收到新证据 | active | 负证据激活 |
| I35 | 策略版本变化后回放 | resolved | 同版本同输入同结果 |

## 8. 结论

- **P2 + `cycle`** 是唯一同时满足安全约束与可用性约束的策略。
- **P3 不可生产**：无迁移来源。
- **残留风险不可消除**：两次错误的正向观察仍会关闭误区（I20）；同源题目无法识别（I07）。这两条只能靠 B2 观察质量或人工复核缓解。
- 所有通过率的分母都是 **35 个合成场景**，不能解释为真实学习效果提升。
