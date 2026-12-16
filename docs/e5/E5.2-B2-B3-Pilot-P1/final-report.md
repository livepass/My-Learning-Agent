# E5.2-B2-B3-Pilot-P1 最终报告

## 1. 基线

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` |
| 分支 | `feat/e52-b2-diagnostic-assessment` |
| 起始 HEAD | `ceea6659b2db6523bb73b2b49e073babf4dfa337` |
| 远程 main（实测） | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb`（未修改） |
| 本轮实验源码提交 / tree / 清单 | 见 `assets/git/delivery.txt`（提交后回填） |
| 真实模型调用 | 0 |

生产代码零改动；未修改 main，未创建 PR，未自动合并，未开始 B3。

## 2. 二十四问

### 1. 48 条人工确认结果是否全部准确导入？

是。`blind_id → case_id` 经 `blind-key.jsonl` 映射，且逐条比对 `human-review-pack.jsonl` 与 `candidate-3.jsonl` 的题目、参考答案、作答、目标描述、领域、概念、rubric，全部一致后才写入记录。不是按行号导入。48 条记录、48 个唯一 case、12 道题、6 个目标、3 个领域。

### 2. 与 candidate-3 的五条标签差异是否完全一致？

是。S44、S41、S33、S27、S25 五条，普通评分变化 5 项，专项认知变化 2 项（S41、S27），与任务书 §5 逐项一致。

### 3. 正式普通评分与专项认知类别分布是什么？

专项认知：correct_understanding 15、misconception_present 16、partial_understanding 5、insufficient_evidence 12。
普通评分：correct 13、partial 13、incorrect 22。
按域分布见 `gold-dataset-review.md` §2。

### 4. Q_PY_04 的等价解法评分标准是否统一修订？

是。`c_method` 澄清为「给出 deepcopy，或对题目给定的两层整数列表能够实现互不影响的等价复制方法」，id 与权重不变，四条样本统一应用，E0/E1/E2 一致。S32 维持 `correct`。

### 5. 三条提示辅助样本是否得到公平处理？

是。E0/E1/E2 的 Prompt 都追加同一个 `<<<HINT_CONTEXT` 块；其余 45 条不含提示；计划生成不接收提示与作答；合成 attempt 的 `hint_level` 随提示状态变化。F05 断言三组 Prompt 实际内容，而不只是数据字段。

### 6. 正式数据是否经过真实校验后冻结？

是。冻结前执行完整 `validateDataset`：0 errors、0 warnings。校验失败时脚本拒绝写入 `gold-v1`（F04 六个反例）。`gold-v1.jsonl` SHA256 `f1852afe…ffc76`。

### 7. 人工标注来源和局限是否如实登记？

是。`reviewer_type: human`、`reviewer_id: project_owner`、`annotation_method: AI_ASSISTED_HUMAN_CONFIRMED`、`annotation_limitation: single_annotator`、`independent_blind_annotation: false`、`inter_annotator_agreement: NOT_AVAILABLE`。原始确认时间记为未知，导入时间单独记录，未冒充。

### 8. 剩余执行保护问题是否已经解决？

代码层面已解决：配置单一来源、阶段上限、Pilot 标签限定、完整响应哈希、费用核验绑定、提示公平。外部条件未满足：凭证、授权、Provider 确认。

### 9. 实际使用的 Provider 和 Model 是什么？

`bailian` / `qwen3.8-flash`，`https://dashscope.aliyuncs.com/compatible-mode/v1`，OpenAI 兼容接口。这是项目当前配置，也是本轮冻结的执行配置；尚未经真实接口验证。

### 10. 官方计价规则及费用限制证据是什么？

官方计费文档：USD 0.15 输入 / 0.47 输出（每 1M tokens，最高区域档），thinking 按普通输出计费。证据与来源见 `provider-model-verification.md` 与 `assets/authorization/pilot-cost-verification.json`。没有可用的项目级硬预算 API，因此采用可执行的调用账本 + 授权绑定约束。

### 11. 12 次真实 Pilot 的保守预算是多少？

输入 ≤ 22,813 tokens，输出 ≤ 24,000 tokens，保守上限 **$0.02**。

### 12. 156 次正式实验的初步费用估算是多少？

输入 ≤ 337,584 tokens，输出 ≤ 312,000 tokens，初步上限 **$0.20**。Pilot 实测 Token 后需更新，不是账单。

### 13. 当前是否具备申请真实 Pilot 执行授权的条件？

具备**申请**条件：数据、配置、费用核验、执行保护、预检均已就绪。**不**具备直接执行条件：授权文件仍为 pending，凭证未设置。

### 14. 哪些条件仍然需要用户确认？

Provider / Model 与推理参数；`B2B3_MODEL_API_KEY`；费用上限与核验哈希的批准绑定；12 次调用授权；提交本轮改动后重跑预检确认源码清洁。

### 15. 本轮真实模型调用是否为 0？

是。预检 `sends_requests: false`，测试全部使用本地模拟 Provider 或离线数据。

### 16. 生产诊断机制是否保持不变？

是。`git diff --numstat HEAD -- apps/learning-agent/src electron` 输出 0 行。

## 3. 测试与工程验证

| 项 | 结果 |
|---|---|
| 实验脚本测试 | 13 文件 / 195 用例通过（含新增 `p1.test.ts` 31 例） |
| 定向生产测试 | 4 文件 / 142 用例通过 |
| 实验脚本类型检查 | 退出码 0 |
| `npm run build` | 成功 |
| `git diff --check` | 退出码 0（仅 LF/CRLF 提示） |
| 生产目录差异 | 0 行 |
| 真实模型调用 | 0 |

未重跑此前完整生产测试，未重跑浏览器验收，未新增前端功能（任务书 §19 明确不要求）。

## 4. 验收矩阵

`acceptance-matrix.md`：G01–G09、G11、G12、G14–G16 PASS；G10 资料 PASS / 实际接口 NOT_VERIFIED；G13 申请就绪 / 批准 BLOCKED。

## 5. 状态登记

```
HUMAN_ANNOTATION_CONFIRMED
AI_ASSISTED_HUMAN_REVIEW
FORMAL_DATASET_FROZEN

FORMAL_SAMPLES_48
FORMAL_QUESTIONS_12
FORMAL_TARGETS_6

PILOT_REFERENCE_DATA_READY
PILOT_EXECUTION_CONFIGURATION_READY
PILOT_COST_LIMIT_VERIFIED
PILOT_EXECUTION_PREPARATION_PASS

PILOT_EXECUTION_APPROVAL_PENDING

EXTERNAL_REAL_MODEL_CALLS_ZERO
MAIN_NOT_STARTED
B3_NOT_STARTED
PRODUCTION_MECHANISM_UNCHANGED
```

`PILOT_EXECUTION_APPROVAL_PENDING` 是真实状态：申请材料已就绪，批准未发生。

## 6. 研究结论

```
INSUFFICIENT_EVIDENCE
```

真实模型调用 0 次，不能判断 E2 相对 E0/E1 的价值。

## 7. 下一步

1. 用户确认 Provider / Model / 推理参数与费用上限。
2. 用户设置 `B2B3_MODEL_API_KEY`。
3. 用户批准 12 次 Pilot，填写授权文件（哈希见 `pilot-execution-readiness.md` §5）。
4. 提交后重跑预检，确认 `ready_for_real_calls`。
5. 获授权后执行 12 次 Pilot，再决定是否申请 156 次 main。
