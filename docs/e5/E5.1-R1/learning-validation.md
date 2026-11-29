# E5.1-R1 学习闭环与模型验证

验证日期：2026-11-29
证据目录：`docs/e5/E5.1-R1/assets/`、`docs/e5/E5.1-assets/`

本报告只说明**学习业务链路实际发生了什么**，不把模拟模型输出等同于真实教学效果，也不把一次正确作答等同于误区修复。

---

## 1. 推荐驱动的针对性教学

E5.1 已实现 `chat.ts` 在真实模型请求中注入经服务端校验的教学行动块（目标知识点、所属课程、推荐原因、活跃误区、学习证据依据、针对性教学要求）。相关原始证据仍保留在 `docs/e5/E5.1-assets/model-input-block.captured.txt` 与 `docs/e5/E5.1-assets/model-context-block.sample.txt`，本轮未改写。

R1 在该链路前端补了一道执行前重校验：`LearnPage.tsx` 在用户点击「开始针对性学习」时重新调用 `getLearningActionContext()`，若推荐已变化或失效（例如 `active_misconception` 变为 `fragile_evidence`），拒绝启动并展示「这条建议已经更新」。真实浏览器证据为 `assets/browser/B18-stale-rejected.png`，确定性组件测试为 `LearnPage.action-intent.test.tsx` 的「re-checks the teaching action on click and refuses a changed recommendation」。

因此本轮证明的是：**教学行动不会在推荐失效后被错误启动**，而不是「AI 教学效果更好」。

## 2. 针对性验证练习

教学轮启动后，`LearnPage.tsx` 提供「进行验证练习」入口（`B04-verification-offer.png`），点击后进入既有练习确认页并保留原课程 ID、知识点 ID、知识点名称、原教学来源与会话约束（`B05-verification-confirm.png`）。

关键业务边界：

- 不自动生成题目，必须用户确认；
- 使用 `application` 题型检验原误区，而不是重复讲解内容；
- 生成请求中的知识点与原教学一致；
- **不携带 `learning_action`**，因此走普通出题与正式证据流程，不伪造 `fragile_evidence`、不把误区状态强改为 `fragile`、不冒充正式复习；
- 刷新后可安全恢复验证入口（`B04b-refresh-restore.png`），切换会话或课程后旧入口消失；
- 普通 AI 教学不出现该入口（`LearnPage.action-intent.test.tsx`）。

验证练习的作答、评分、记录正式证据在真实浏览器完成（`B06`–`B08`）。模拟评分 Provider 返回 `partial`（部分正确），用于验证「部分正确也如实记录、不自动消除误区」。

## 3. 正式证据与建议变化

| 证据 | 内容 |
|---|---|
| `assets/state-before-after/g3-e51-state.json` | E5.1 既有 G3 状态前后证据：`concept_1ee1f009af54` 的证据数由 2 增至 4，`reason_code=fragile_evidence`、`action=practice` 的非身份字段按最新上下文更新，状态标签 `fragile`。R1 把它作为「证据写入后建议刷新」的参照资产归档，不冒充 R1 新采集。 |
| `assets/browser/B09-today-after.png` | R1 真实浏览器中，验证练习证据写入后返回今日页，建议重新计算并展示。 |
| `assets/browser/browser-summary.json` | 正式复习证据：`concept_id=concept_review`、数学课程 `course_id`、`attempt_id=qg_e158a616134649f3b15d4e223b8c27ac`，由真实评分/证据链产生。 |
| `assets/browser/B17-review-recorded.png` | 跨课程复习记录结果页面。 |

R1 未修改评分语义、证据权重、画像投影或推荐刷新时机；验证练习沿用既有 `评分 → 正式证据 → 知识状态 → 建议刷新` 路径。

## 4. 跨课程复习

真实浏览器使用双课程 fixture：

1. 在「英语同义替换」会话中打开属于「高等数学」的到期复习 → 页面提示「当前会话属于另一门课程」并拒绝（`B15-review-course-mismatch.png`）；
2. 通过真实 `POST /api/courses/{math}/learning/start` 创建数学课程会话，加载课程列表后复习按钮可用（`B16-review-ready.png`）；
3. 生成复习题（`B16-review-question.png`）、作答、评分、记录正式证据（`B17-review-recorded.png`）；
4. `browser-summary.json` 同时记录两个真实会话文件名与证据的课程归属。

服务端门禁另有真实 HTTP 证据：`assets/http/review-gate-after.txt`（9 例通过）验证 R310 跨课程拒绝、R301–R304 资格拒绝、R305–R309 合法放行、R312 无副作用、R313 普通练习、R314 幂等重放。修复前的资格绕过复现保留在 `assets/reproduction/F03-review-bypass-before.txt`。

## 5. 实际模型请求

浏览器验收使用确定性模拟 Provider（本地 OpenAI-compatible HTTP 服务），而非真实大模型：

- 请求按内容分流：含 `judgment` → 评分结果；含 `reference_answer` → 题目（按提示词区分 `application` / `transfer` / `free_recall`）；否则 → 针对性教学文本；
- 支持 SSE 流式与非流式两种响应，覆盖真实调用形态；
- 记录调用次数：`provider_calls = 7`（`browser-summary.json`、`browser-run.txt`）；
- 失败注入：B22 关闭 Provider 后点击生成练习，页面出现 `502` 错误反馈且未伪造成功题目（`B22-model-failure.png`）。

这证明**模型输入/输出链路、出题边界与失败反馈在真实系统中可用**；模拟 Provider 的固定文本不能用于评价教学内容的针对性、反例质量或检查题有效性。

## 6. 真实模型验证及其边界

| 项目 | 结果 |
|---|---|
| 受控连通性检查 | `assets/model/real-model-check.txt` |
| 配置来源 | 用户 `runtime/config/config.json`，`defaultProvider=bailian`，**未修改** |
| 请求 | `POST <baseUrl>/chat/completions`，`max_tokens=5` |
| 结果 | `HTTP 403 Forbidden`（elapsed 1.1s） |
| 登记状态 | **`REAL_MODEL_VALIDATION_NOT_EXECUTED`** |
| 约束遵守 | 未改 API 密钥、未改模型配置、未更换用户指定模型、未输出密钥、未重试 403、未绕过供应商限制 |

因此任务 §10.2 的 Q01–Q08（是否围绕目标知识点、是否识别误区、针对性解释/反例、有效检查题、不提前给答案、不无依据宣称掌握、验证练习保留目标、正式证据更新）在本轮**均未执行真实模型评价**。按任务 §10.3，该环境限制在其他强制工程门禁通过时允许作为已知限制保留，且不得以此为由跳过真实浏览器与模拟模型闭环——本轮已完成后者。

## 7. 误区修复真实性（明确限制）

本轮**未**修改 `applyEvidenceToLinkedMisconception()`、`evidence-adapter.ts`、`state-engine.ts` 或 `learner-tools.ts`。当前正式练习证据适配器无法携带合法 `misconception_id`，因此：

- 验证练习可以针对原知识点产生真实证据，并触发既有知识状态与建议更新；
- 但**不能**据此宣称原误区已修复，R1 没有根据一次正确作答自动修改误区状态，没有新建误区解除规则，没有手工把状态改为 `resolved`，也没有改变 L1 证据契约；
- 若需要证据结构变更以支持合法关联，属于后续独立研发事项，不在本轮范围。

## 8. 结论边界

- 已完成：推荐驱动教学的执行前校验、教学→验证练习衔接、真实证据写入与建议刷新、跨课程复习隔离、服务端资格门禁、模拟模型与真实浏览器闭环。
- 未完成：真实模型教学效果验证（Provider 403）、长期学习效果统计验证、误区与练习证据的自动关联。
- 少量模拟模型实验只能验证功能与链路，不能证明长期学习效果显著提升。
