# E5.2-B3-P4-R1 真实 DeepSeek 验收报告

## 1. 实际模型身份

| 项 | 值 |
| --- | --- |
| Provider | `maas-api` |
| Base URL | `https://maas-api.antdigital.com/v1` |
| API | `openai-completions` |
| 请求模型 | `deepseek-v4.1-flash-1214` |
| 返回模型（日志 `model` 字段） | `deepseek-v4.1-flash-1214` |
| `/v1/models` | HTTP 200，20 个模型，包含 `deepseek-v4.1-flash-1214` |
| contextWindow | 128000 |
| maxTokens | 8192 |

配置在运行时从 `runtime/config/config.json` 读入临时隔离目录；未写入仓库、未打印 Key。

## 2. 预算与执行

- 推理调用总上限 40；本轮约 **38 次**（逐条 assistant 轮次 + side-channel 调用）。
- 隔离环境：`%TEMP%/e52p4r1-*`（运行脚本创建，`KEEP_HOME=1` 保留用于核对）。
- 台账：`assets/call-ledger.jsonl`（21 行）。
- token：**15 行 UNKNOWN**（R0/R1 阶段 side-channel 用量日志未上线，未填 0）；有数值的行合计 input 21,603 / output 3,600 / total 40,435。
- 费用：模型单价未在本轮获得，`estimated_cost` / `actual_cost` 均标 **UNKNOWN**。

## 3. 各场景结果

### R0 连接与协议（2 次调用）

- R0-02 流式教学：HTTP 200，终端 `done`，9.2s，221 字符中文；日志 `message_end`：input 3591 / output 1116（toolUse）、4800 / 121（stop）。
- R0-03 结构化出题：HTTP 200，`created=true`，**首次解析成功**（无 Markdown 围栏、无空 content），题干 311 字符。

### R1 真实教学 / 出题 / 评分

| 场景 | 结果 |
| --- | --- |
| R1-01 教学 | `done`，非空，6.1s / 10.4s / 5.3s（三次运行） |
| R1-02 普通出题 | 200，解析成功；`free_recall` 题 180–185 字符 |
| R1-03 正确答案评分 | 200，评分返回 `partial`（0.25 / 0.5）；原因是验收答案是通用解释，未回答题面要求的代码输出 —— **H 类，非模型错误** |
| R1-04 错误答案评分 | 200，`incorrect` 0；四条 rubric 全部 `not_met`，feedback 准确指出「b = a 会创建新列表并复制元素」的错误 |

### R2 误区诊断与修复闭环

- **R2-01**：targeted teaching turn 完成 → `teaching_offer` 产生（`purpose: repair`），accept 200。
  注：前 3 次 R2 失败是夹具 `courseKey` 与 `conceptKey` 不一致导致课程归属丢失（H 类），修好后才拿到 offer。
- **R2-03 negative**：`assessment.result=incorrect`，`diagnosis.verdict=misconception_present`，`evidence.qualification=negative`，`can_count_as_independent=false`，记录保持 `active`、count 0。
- **R2-03 partial**：`assessment.result=partial`（0.25），`diagnosis.verdict=partial_understanding`，`qualification=partial`，记录保持 `active`。
- **R2-02 correct1**：**生成失败** HTTP 502，`stopReason=length`，`maxTokens=4096`，27.4s —— 模型对这道验证题（含诊断计划）输出超过 4096 token 被截断。
- **R2-02 correct1（续跑）**：`assessment.result=partial`（0.385），`diagnosis.verdict=partial_understanding`。
- **R2-02 correct2（续跑）**：`assessment.result=partial`（0.55），`diagnosis.verdict=partial_understanding`。

结论：真实模型能够区分目标误区（`misconception_present`）与部分理解（`partial_understanding`），且 `qualification` 与记录状态一致（不进入 repairing、不产生提案）。但「独立正确 → repairing → 两次 → `proposed_resolved`」这个正向闭环**未在真实模型上取得证据**：两次「正确」答案都因未写出程序输出被判 partial（H 类）。

### R3 复核

未执行（预算与拦截，见下）。

## 4. 失败与观察

| 类别 | 观察 |
| --- | --- |
| H 验收数据设计 | 通用解释式答案与模型出的「读代码写输出」题不匹配，导致 correct 被判 partial（R1-03、R2 correct1/correct2） |
| G 输出长度 | 一次验证题生成截断（`stopReason=length`, `maxTokens 4096`）；其余生成输出 1179–4009 token，接近上限 |
| 预算/权限 | `live.mjs r1b`（真实评分）被 auto 模式分类器拦截，未重试；按预算规则停止后续真实调用 |
| 模型语义 | 未见知识性错误：教学解释、评分反馈、诊断判定均与本轮预期一致 |

## 5. 兼容性判断

- 接入稳定：流式、结构化输出、`usage` 字段（input/output/total/cacheRead）均可读。
- 5 次教学 + 6 次生成 + 6 次评分均未出现解析失败或空 content；唯一异常是 1 次输出截断。
- 该模型在 `reasoning: false` 下仍有较长输出（最高 4009 token），对 `maxTokens 4096` 的验证题生成偏紧。

## 6. 后续最小任务

1. 用按题面独立推导的答案跑 R2-06/R2-08/R2-09。
2. 真实模型跑 R3 复核。
3. 评估是否把验证题生成的 `maxTokens` 从 4096 上调（或对截断重试一次）。
