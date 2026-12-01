# E5.1-R2-Final 可信名称与生成主题身份验证

验证日期：2026-12-01
测试：`apps/learning-agent/src/server.e51-r2-final-semantic.test.ts`
修复前证据：`assets/http/FN-before.txt`
修复后证据：`assets/http/FN-after.txt`

---

## 1. 风险模型

`concept_id` 是题目、检查点、证据与推荐的业务身份；`concept` 文本决定模型围绕什么主题生成。若客户端保留合法 `concept_id` / `course_id` / `learning_action` / `kind`，只把 `concept` 换成无关主题，可能出现：

```text
模型围绕 Python 出题
    ↓
题目 concept_id 仍是英语知识点
    ↓
评分与正式证据写入英语知识点
```

这不是「用户确认名称」的自由度问题，而是推荐目标的语义污染：推荐说学英语，证据记在英语，实际练的是 Python。

R2 的契约说明（`E5.1-R2/source-audit.md` §5）认为「`concept_id` 是身份，`concept` 是提示文本」，但没有验证「可信名称存在时，客户端能否替换主题」。本轮用真实 HTTP 验证。

---

## 2. 修复前结果

| 编号 | 场景 | 修复前 | 判定 |
|---|---|---|---|
| FN01 | 可信名称与客户端主题一致 | 200；模型提示词含权威名称 | PASS |
| FN02 | 可信名称存在，客户端主题为「Python 多线程编程」 | **200；模型提示词含 Python，题目 `concept_id` 仍为英语概念** | **缺陷复现** |
| FN03 | 仅空白差异 | 200；提示词含权威名称（带空白） | PASS（未规范化） |
| FN04 | 无可信名称，用户确认自定义名称 | 200；提示词含自定义名称 | PASS |
| FN05 | 普通自主练习自由主题 | 200；提示词含自由主题 | PASS |
| FN06 | 已提交请求幂等重放 | 返回原题，无新模型调用 | PASS |
| FN07 | 知识点 ID 与行动声明不一致 | 400 | PASS |
| FN08 | 知识点课程与会话课程不一致 | 409 | PASS |

`FN-before.txt` 的失败断言：

```text
expected '{"model":"dummy","messages":[...' to contain 'significant 与 important 的语境区别'
```

即模型实际收到的是 Python 主题，而不是推荐知识点的可信名称。

---

## 3. 修复方式（方案二：服务端权威名称生成）

只对**声明了推荐行动且推荐带有可信名称**的新请求生效：

1. `sessions.ts` 的行动门禁在解析出 `resolution.recommendation` 后，若 `name_available !== false` 且 `concept_name` 非空，把可信名称放入 `QuestionRequestGate.conceptLabel` 返回；
2. `question-service.ts` 在 replay 与门禁之后得到 `conceptLabel = gate.conceptLabel ?? request.concept_label`；
3. L2 检索 query、知识选择 query、模型生成提示、题目展示标签使用 `conceptLabel`；
4. **请求指纹仍使用原始 `request.concept_label`**，`concept_id`、`kind`、`learning_action`、题目 ID 与证据身份不变。

这样既不改变「客户端请求的幂等键」，也不让客户端主题移动生成目标。

### 3.1 历史兼容

| 契约 | 处理 |
|---|---|
| 已提交请求的 fingerprint | 仍按原始 label 计算，未变 |
| 已提交请求的重放 | replay 在门禁之前，直接返回原题（FN06） |
| 无可信名称 | `conceptLabel` 不返回，沿用用户确认名称（FN04） |
| 普通自主练习 | 无 `learning_action`，不返回 `conceptLabel`（FN05） |
| 空白/名称规范化 | 可信名称使用 `trim()` 后的档案值，FN03 的展示标签与提示词一致 |
| 课程/题型/资格门禁 | 未修改 |
| 历史题目 | 不追溯改写 |

### 3.2 未采用方案

| 方案 | 原因 |
|---|---|
| 拒绝「主题不一致」的请求 | 需要定义「不一致」的语义边界；会破坏合法别名与用户确认名称 |
| 同义词/模糊语义匹配 | 任务明确禁止未经验证的模糊匹配 |
| 修改 `request.concept_label` 后再算指纹 | 会让历史请求重放失配，破坏幂等 |
| 新建同义词表 | 超出 E5.1 范围，且无产品定义 |

---

## 4. 修复后结果

`FN-after.txt`：**8/8 通过**。

| 编号 | 修复后 |
|---|---|
| FN01 | 200；提示词含权威名称；题目 identity 不变 |
| FN02 | 200；提示词含权威名称，**不含 Python**；题目 `concept_id` 仍为英语概念 |
| FN03 | 200；提示词含权威名称 |
| FN04 | 200；提示词含用户确认名称（无可信名称时不覆盖） |
| FN05 | 200；普通练习仍可自由主题 |
| FN06 | 幂等重放返回原题，`providerCalls` 不变 |
| FN07 | 400 |
| FN08 | 409 |

### 4.1 最终不变量

对具有可信名称的推荐练习：

```text
推荐目标（concept_name）
    = 模型生成主题（gate.conceptLabel）
    = 题目 concept_id 对应的知识点
    = 正式证据归属知识点
```

字符串层面的 `concept` 可以与档案名称有空白差异，但生成主题不再接受无关替换。

---

## 5. 边界

- 本轮只验证「明显无关主题」的替换；不证明模型生成内容在语义上绝对正确。
- 无可信名称时仍依赖用户确认（E5.1 T06），本轮未改变。
- 未新增误区关联、同义词归并或语义匹配。
- 该修复改变了「可信名称 + 客户端自定义主题」的生成结果（现在使用权威名称），这是本任务要求的行为；普通练习与历史重放不受影响。
