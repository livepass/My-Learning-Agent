# Pilot 真实执行结果

## 状态

```
NOT_EXECUTED
```

本轮**未执行**真实模型调用（0 次）。用户尚未批准。

本文件不填充任何模拟结果。真实执行后，以下内容将从此处开始记录；当前所有字段均不存在，不视为通过。

## 执行后应填写的内容

### 1. 调用审计（G01）

| call_id | logical_task_id | arm | question_id | case_id | requested_model | returned_model | request_sha256 | response_sha256 | status | finish_reason | input_tokens | output_tokens | reasoning_tokens | latency_ms | reserved_cost | estimated_actual_cost |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|

（执行后由 `assets/call-ledger/pilot-real/ledger.jsonl` 与 `assets/runs/pilot-real/raw/*.response.json` 生成。）

### 2. 统计

- 实际调用次数：未执行
- 未发出任务：未执行
- 未知结果调用：未执行
- 成功 / 失败：未执行
- 总输入 / 输出 / 思考 Token：未执行
- 平均 / 最大延迟：未执行
- 费用预留总额：未执行
- usage 估算费用：未执行
- 账单金额：**账单尚未核实**

### 3. 计划语义审核（G02）

三个计划的结构与语义审核将在真实生成后进行，结果写入 `diagnostic-plan-semantic-review.md`。

### 4. 三组评分与诊断（G03）

逐样本对照表将在真实执行后写入。

### 5. E2 证据语义审核（G04）

逐指标审核将在真实执行后写入 `evidence-semantic-review.md`。

## 结论限制

即使执行完成，本轮对核心研究问题的结论仍为 `INSUFFICIENT_EVIDENCE`。3 条样本不支持 E2 优于 E1 的推断。
