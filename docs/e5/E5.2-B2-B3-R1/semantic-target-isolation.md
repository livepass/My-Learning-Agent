# 两个权威误区的语义隔离

## 1. 缺陷（F09）

`docs/e5/E5.2-B2-B3/assets/phase-zero/authority-chain-2.json`：

- 画像目标：`misc_v2_d25c4684…`，描述“认为浅拷贝会递归复制所有嵌套对象”（M2）；
- 身份链：画像 → 教学邀请 → 待修复目标 → 冻结计划 → 诊断，五处 `misconception_id` 全等；
- 冻结计划的指标：`c_assign`、`c_copy`、`m_independent`、`m_copy_on_assign`。

这些指标描述的是“赋值会复制对象”（M1）。身份隔离正确，**语义隔离不成立**。

## 2. 两个目标的场景

| 目标 | 描述 | 场景 |
|---|---|---|
| M1 | 认为 Python 赋值会自动复制对象 | `a = [1, 2]; b = a; b.append(3); print(a)` |
| M2 | 认为 Python 浅拷贝会递归复制所有嵌套对象 | `a = [[1, 2], [3, 4]]; b = a.copy(); b[0].append(5); print(a)` |

M2 的计划必须围绕：外层是否复制、内层是否共享、浅拷贝是否递归、修改嵌套对象的影响。

## 3. 验证方式

`scripts/e52-b2b3-r1-semantic-isolation.mts`：

- 启动真实服务进程（`apps/learning-agent/src/server.ts`）；
- 用生产 L1 写入路径在子进程中播种两条误区（`recordEventAndUpdateProfile`），
  所以信任资格是真实的（`origin_event_id` 可证）；
- 每一条链路走完整权威路径：画像 → 教学 → 邀请 → 接受 → 出题 → 冻结计划 →
  作答 → 评估 → 定稿；
- **不替换 `validateRequest`**，不伪造目标。

Provider 是确定性 fixture：它按 Prompt 中出现的误区描述返回对应提案。这只证明工程链路
能承载语义区分，**不宣称真实模型具备该能力**。

## 4. 十个用例

| 用例 | 目标 | 作答 | 期望 | 实际 |
|---|---|---|---|---|
| M1-correct | M1 | 赋值共享、复制才新建 | correct_understanding | ✅ |
| M1-misconception | M1 | 赋值复制、互不影响 | misconception_present | ✅ |
| M2-correct | M2 | copy() 只复制外层、内层共享 | correct_understanding | ✅ |
| M2-misconception | M2 | 浅拷贝递归复制、内层不影响 | misconception_present | ✅ |
| M1-correct-on-M2 | M2 | 赋值共享答案 | insufficient_evidence | ✅ |
| M1-misconception-on-M2 | M2 | 赋值复制误区答案 | insufficient_evidence | ✅ |
| M2-correct-on-M1 | M1 | 浅拷贝共享答案 | insufficient_evidence | ✅ |
| M2-misconception-on-M1 | M1 | 浅拷贝递归误区答案 | insufficient_evidence | ✅ |
| M1-unrelated-error | M1 | append 复杂度错误 | insufficient_evidence | ✅ |
| M2-unrelated-error | M2 | 元组可变性错误 | insufficient_evidence | ✅ |

10/10 符合预期。原始输出：`assets/semantic-isolation/isolation.json`。

## 5. 三项分别验证

| 性质 | 判据 | 结果 |
|---|---|---|
| 身份隔离 | 每次诊断的 `misconception_id` 等于该链路播种的 id | `identity_isolated: true` |
| 语义隔离 | M1 计划只提赋值、不提外层/内层/浅拷贝；M2 计划提外层/内层/嵌套 | `semantic_isolated: true` |
| 其他错误不误归因 | 两条无关错误在各自计划下都判 `insufficient_evidence` | 通过 |

M2 计划的实际指标：

```
c_outer: 说明 copy() 复制了外层列表
c_inner: 说明内层列表仍与原列表共享
m_recursive: 认为浅拷贝会递归复制所有嵌套列表
m_isolated: 认为修改内层元素不会影响原列表
```

## 6. 证据内容

每条链路在 `assets/semantic-isolation/isolation.json` 的 `cases` 中保存：

```
key  target  label  answer
expected_verdict  actual_verdict  matches_expectation
misconception_id（诊断）  plan_misconception_id（计划）  plan_target_snapshot
plan_indicators  status
```

`semantic_checks` 保存逐条的计划文本判据：是否提到外层/内层/嵌套/浅拷贝、是否只提赋值、
计划身份是否等于该链路播种的 id。

链路中间的每一步（教学邀请、生成题目、作答 revision、定稿）只用于推进流程并断言成功，
**不逐项归档**——这些步骤在运行中被断言（`offer.misconception_id === misconceptionId`、
`status === 200`、`attempt.progress.stage`），任一失败脚本会抛错而不是写出结果。
画像前后状态未单独落盘，只保存播种的两个 id（`seeded.m1` / `seeded.m2`）。

该文件同时是 `PHASE_ZERO_EVIDENCE_PASS` 的绑定对象：授权文件记录它的 sha256。

## 7. 边界

- 确定性 Provider，不是真实模型。
- 只证明工程链路支持合理区分，不证明真实模型能稳定区分。
- 真实模型的语义区分能力需要在主实验后单独评估（`known-limitations.md`）。
