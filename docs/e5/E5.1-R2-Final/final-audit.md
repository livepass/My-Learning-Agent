# E5.1-R2-Final 收尾审计

审计日期：2026-12-01
分支：`fix/e51-r2-final-regression`（不新建 R3）
父提交：`22cdb736edddb1a28e01536c85da20b5497b4c7c`（R2，保留）

---

## 1. 基准与证据保留

| 项目 | 值 |
|---|---|
| `origin/main` | `8f9ccaedc2b1889b8aa9aa7f16534fdcdd5bbf07`（未变） |
| R2 父提交 / Tree | `22cdb73` / `479b77780b73429cbf43007fc5990050c011d2d0` |
| 本轮开始工作区 | clean |
| 原 R2 证据 | `docs/e5/E5.1-R2/assets/` 原样保留，未覆盖 |
| 本轮新增 | `docs/e5/E5.1-R2-Final/`（报告 + 证据 + 修订脚本） |

R2 的 `acceptance.md` 与 `browser-validation.md` 只做两处事实更正（场景总数 50→44、`provider_calls` 27→28），不改历史结论、不删失败日志。

---

## 2. Final-01：验收断言吞异常

### 2.1 原问题（已确认）

`E5.1-R2/assets/browser/run.mjs` 有 5 处：

```js
await page.getByText(/已完成记录|已记录|正式学习证据|学习证据/)
  .first().waitFor({ timeout: 30000 }).catch(() => {});
record("BR204", true, "review evidence recorded");
```

超时被吞掉后仍记 PASS。涉及 BR212、BR204、B22、B23（两处）。

### 2.2 处理

重写为 `docs/e5/E5.1-R2-Final/assets/browser/run.mjs`：

- 引入 `node:assert/strict`；每个场景用 `step(id, fn)`，`fn` 内断言失败即抛错；
- 生成/提交用 `page.waitForResponse` 校验真实 HTTP 状态与响应体；
- 证据归属校验 `/api/learner/profile`、`/api/courses/bindings/session/:id` 与 profile 投影；
- 任一 FAIL → `process.exitCode = 1`，并自动截 `FAIL-<id>.png`；
- 移除所有「等待后无条件 PASS」的写法；保留的 `waitForTimeout` 只用于 UI 动画/渲染缓冲，不参与成功判定。

### 2.3 负向验证（脚本自身）

```bash
R2_NEGATIVE_AT=BR204 node run.mjs
```

在 BR204 把期望知识点替换为 `concept_wrong`。结果（`assets/script-negative-check/negative-BR204.txt`）：

```text
FAIL BR204 negative-capable identity assertion
FAILURES 1
EXIT=1
```

证明断言失败不会被吞掉、不会被记为 PASS、退出码非零。该检查只改测试期望，不改生产数据。

---

## 3. Final-02：正式证据与建议刷新证据

修订脚本在以下位置断言并导出（`assets/browser/evidence.json`）：

| 场景 | 断言 | 证据 |
|---|---|---|
| BR203 | 生成响应 200；`question.concept_id=concept_review`；`kind=free_recall`；`review=true`；`question_id` 非空 | `evidence.questions` |
| BR204 | finalize 200、`replayed=false`、`attempt.stage=completed`、`profile_version` 递增；新 `evt_*` 恰好 1 条；`state.course_id=math`；题目概念=证据概念 | `evidence.finalizes` / `profiles.BR204_*` |
| BR212 | S0/S1/S2 快照；教学本身不新增练习证据；finalize 后 `evt_*` 恰好 1 条；`state.course_id=english`；mastery 变化；重新读取 `/api/learner/recommendations` 并检查今日页 | `profiles.S0/S1/S2` / `recommendations` |
| B23 | 注入 500 后 `profile` 证据数不变；重试 200、`replayed=false`、新增 `evt_*` 恰好 1 条 | `profiles.B23_after` |

一次作答会产生 `evt_*`（attempt 证据）与 `evd_*`（派生投影）各一条，二者语义不同，不是同一证据重复；断言对 `evt_*` 计数为 1。

BR212 不要求推荐类型必然改变：教学前 `learn/active_misconception`，证据写入后仍可能保持；本轮证明的是「证据写入、画像版本前进、建议重新读取、页面与服务端一致」。

---

## 4. Final-03：BR211 场景拆分

| 编号 | 场景 | 结果 |
|---|---|---|
| BR211-A | 成功教学 → 入口存在 → 刷新 → 入口消失 | PASS（`BR211A-success-reload.png`） |
| BR211-B | 教学失败 → 无入口 → **在重试成功前刷新** → 仍无入口 + 重新开始按钮 | PASS（`BR211B-before/after-reload.png`） |

原 R2 的 BR211 实际是 BR211-A，已在 `browser-validation.md` 中说明并拆分。BR211-B 保存了失败前后 URL（`evidence.br211b`），两者相同，说明刷新没有产生新的伪造状态。

---

## 5. Final-04：移动端实际交互

390×844 与 320×640 分别执行 MF01–MF08：

| 编号 | 实际动作 | 断言 |
|---|---|---|
| MF01 | 打开跨课程复习页 | 提示可见；按钮可见、启用、可滚动到 |
| MF02 | 点击「新建练习会话」 | 真实点击；`course-context` 返回课程 B |
| MF03 | 教学确认页 | 知识点文本可见；开始按钮可见且启用 |
| MF04 | 点击开始教学 | 真实收到教学回复 |
| MF05 | 点击验证入口 | 进入准备页，确认按钮出现 |
| MF06 | 验证确认页 | 按钮可见、启用 |
| MF07 | 注入教学失败 | 错误可读；重试按钮启用 |
| MF08 | 横向溢出 | 0px |

不再只检查今日页的 `scrollWidth`。

---

## 6. Final-05：可信名称与生成主题

**风险已复现**：FN02 中客户端保留英语 `concept_id`，把 `concept` 改为「Python 多线程编程」，服务端返回 200，模型提示词围绕 Python，题目与证据仍归英语知识点。

**已修复**（唯一生产代码改动）：

- `sessions.ts`：行动门禁在推荐有可信名称时返回 `conceptLabel`；
- `question-service.ts`：replay 与门禁之后，用 `conceptLabel` 作为检索 query、生成提示与题目展示标签；**指纹仍用原始 `request.concept_label`**。

修复后 FN01–FN08 全部通过（`assets/http/FN-after.txt`），普通练习、无可信名称的用户确认、幂等重放均不受影响。详见 `semantic-identity-validation.md`。

---

## 7. Final-06：材料一致性

- 场景总数更正：R2 矩阵为 **44 项**（10+10+14+10），不是 50；已在 R2 `acceptance.md` 就地更正并注明日期；
- `provider_calls`：R2 文档 §7 的 27 更正为 28（与同文档 §1/summary 一致）；
- 本轮所有数字以最后一次 `browser-summary.json` / `browser-run.txt` / `full-suite-final.txt` / `build-final.txt` 为准；
- 证据在清理临时 HOME **之前**写入 `assets/browser/evidence.json`（题目 ID、证据 ID、画像版本、课程/会话、S0/S1/S2）；
- 输出中无密钥；日志只含 127.0.0.1、临时目录名与 fixture 数据。

---

## 8. 实际生产代码修改范围

| 文件 | 修改 | 原因 |
|---|---|---|
| `apps/learning-agent/src/server/routes/sessions.ts` | 门禁返回 `conceptLabel`（可信名称） | Final-05 修复 |
| `apps/learning-agent/src/learning/question-service.ts` | 门禁后使用 `conceptLabel` 生成；指纹保持原 label | Final-05 修复 |

未修改推荐算法、资格规则、证据权重、B2 状态机、评分、课程生命周期、E4.9i、AppShell、用户数据/配置。

新增测试：`apps/learning-agent/src/server.e51-r2-final-semantic.test.ts`（FN01–FN08）。

---

## 9. 未执行与限制

- B16（练习迟到响应）、B17（未完成练习保护）、B21（语言切换）未单独留浏览器证据；由既有 jsdom/Store 测试覆盖；
- B23 只覆盖「服务端未写入」类失败，未覆盖「已写入但客户端未收到」；
- 真实模型仍 403，未执行真实教学效果验证；
- 误区关联 `misconception_id` 的正式证据机制仍未实现（E5.2 范围）。
