# 运行时计划校验

规范 §3.5 要求：计划校验不得只依赖 TypeScript 静态类型。本文件说明为什么，以及实现了什么。

原型：`prototype/diagnostic-core.mts` 的 `validatePlan(input: unknown)`。
用例：`assets/contract-tests/schema-tests.json`（S01–S15）。

---

## 1. 为什么静态类型不够

A1 的签名是 `validatePlan(plan: DiagnosticPlan | undefined)`。调用方只要写了 `as DiagnosticPlan`，编译期就通过：

```ts
const plan = JSON.parse(raw) as DiagnosticPlan;   // 编译通过，运行时可能是 null
diagnose({ plan, ... });                          // 编译通过
```

计划的三个真实来源都不可信：

| 来源 | 不可信的原因 |
| --- | --- |
| 生成模型返回的 JSON | 模型可以返回任何结构，包括 `null`、数组、多余字段 |
| 持久化读回的历史记录 | 文件可能被手工修改、被旧版本写入、被并发写坏 |
| 测试里构造的畸形值 | 本来就该被拒绝 |

`null`、`[]`、`"not a plan"`、`{ misconception_id: 12345 }` 在 `as DiagnosticPlan` 之后都能通过编译。因此校验必须对 `unknown` 执行。

## 2. 校验覆盖的 12 类情形

| # | 情形 | 用例 | 实际拒绝理由 |
| --- | --- | --- | --- |
| 1 | `null` | S01 | `plan is null or undefined` |
| 2 | `undefined` | S02 | 同上 |
| 3 | 数组而不是对象 | S03 | `plan is an array, expected object` |
| 4 | 基本类型 | S04 | `plan is string, expected object` |
| 5 | 字段类型非法 | S05 | `misconception_id must be a non-empty string within limit` |
| 6 | 未知字段 | S06 | `unknown plan keys: extra_field` |
| 7 | 组目的非法枚举 | S07 | `group purpose invalid: g_x` |
| 8 | `matching` 非法 | S08 | `group matching invalid: g_y` |
| 9 | 字符串超长 | S09 | `indicator description invalid: c_outer` |
| 10 | 指标 id 重复 | S10 | `indicator_id duplicated: c_outer` |
| 11 | 组跨侧引用 | S11 | `group side mismatch: g_outer -> m_recursive` |
| 12 | 缺 signature 组 | S12 | `no misconception_signature group` |
| 13 | 缺必要组 | S13 | `no required_correct_understanding group` |
| 14 | 悬空引用 | S14 | `dangling indicator reference: g_outer -> c_ghost` |
| 15 | 正确指标不属于任何组 | S15 | `correct indicator not in any group: c_dead` |

（13–15 是规范 §3.5 明确要求、A1 未覆盖的三项。）

`S00-valid-plan` 断言 A1 的两份基线计划（M1 / M2）必须通过校验——防止校验过严把合法计划也拒掉。

## 3. 两处刻意保留的宽松

### 3.1 引文校验失败是降级，不是拒绝

计划校验拒绝的是**计划结构**。模型输出里的引文不存在、引文超长，属于“这条观察不成立”，不是“整份输出不能用”。它们降级为 `not_observed` 并留痕（`quote_mismatch` / `quote_too_long`）。

**区别**：计划是冻结前写入的，非法计划说明数据已经坏了，必须拒绝；引文是每次评分现场产生的，单条引文不合格不该让整次诊断失败。

### 3.2 `target_description_snapshot` 不在原型里

`diagnostic-contract-final.md` §1 的契约里有 `target_description_snapshot`，但原型没有这个字段。原因：原型只验证**判定逻辑**，不验证服务端写入链路；该字段由服务端从 `repair_target.description` 写入，不来自模型，不参与判定。实现阶段必须加上，并且它的校验规则（非空、长度上限）应与 `misconception_id` 一致。

这一点在 `contract-freeze.md` §4 的“实现时必须补”里登记。

## 4. 校验不能做什么

**结构合法 ≠ 有诊断价值。** 一份计划可以完美通过上述 15 项检查，同时：

- 必要指标写成“能说出浅拷贝的定义”——任何复述都能满足；
- signature 指标写成“答错了”——任何错误都触发；
- 所有指标描述互相重复。

这类问题只能靠 `diagnostic-plan-quality.md` §2 的三层检查与人工复核。运行时校验**不声称**能判断语义。

## 5. 用例运行方式

```powershell
npx tsx docs/e5/E5.2-B2-A1-R1/prototype/run-experiments.mts
```

结果写入 `assets/contract-tests/schema-tests.json` 与 `assets/contract-tests/assertions.json`。15 条 schema 断言全部 `ok: true`。
