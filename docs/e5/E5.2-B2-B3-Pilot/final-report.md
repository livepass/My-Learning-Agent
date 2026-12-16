# E5.2-B2-B3-Pilot 最终报告

## 1. 基线

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` |
| 分支 | `feat/e52-b2-diagnostic-assessment` |
| 父提交（R2.1 记录提交） | `14c6c1160dbf4cb3ae33e23045634ea30801678a` |
| R2.1 实际实验源码 | `648a655ad22b7c7bac5d36a56bbf946d300fef30` |
| R2.1 源码 tree | `8aed69cd952ae828461bf16be878b471a7d6eea1` |
| R2.1 源码清单 | `0d769c2edc88a0dd7199e479ff5fefa2a8095b3dc1e3b943987fc41a381fbbe2` |
| R2.1 交付提交 | `fe655ed88278741592cdedc0823672cc322bbb60` |
| 远程 main（实测） | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb` |
| 本轮 P0 提交 | `63822398e64c7ae1482944c69787adfe3668cb35` |
| 本轮源码冻结 | 见 `assets/git/delivery.txt`（提交后回填） |

生产代码零改动；未修改 main，未创建 PR，未自动合并。

## 2. §18 十二问

### 1. R2.1 剩余执行保护问题是否真正解决？

是。`remainingCalls()` 已被 `accounting.ts` 取代，恢复时区分六类任务；调用顺序改为
「任务登记 → 账本分配 call_id → 任务绑定 → 发出请求」；完整响应落盘；证据完整性在每次恢复前
校验。P01–P13 共 24 个用例覆盖。

### 2. 严格预算下的中断恢复是否能够避免重复付费？

能。P02：50 次以外的小规模严格 12 次预算下，中断后恢复累计正好 12 次。P03：Provider 已收到
请求但回复未保存时，同一 prompt 不再发送。P04：回复已保存时离线恢复，不新增请求。

### 3. 原始模型输出及冻结计划是否具备可靠的完整性保护？

是。原始文本、完整响应、冻结计划、评分结果各自有哈希并在恢复前校验；计划记录新增自封
`record_sha256`。篡改任一文件都会拒绝恢复且不发请求；指标入口把篡改结果记为 `INCOMPLETE`。

### 4. 正式 48 条数据是否由真实人工完成审核？

没有。`annotation-records.jsonl` 仍为空，`HUMAN_ANNOTATION_PENDING`。审核包已就绪，冻结脚本
在无人工作记录时拒绝生成 `gold-v1`。

### 5. 当前真实使用的是哪个 Provider 和 Model？

项目配置为 `bailian` / `qwen3.8-flash`（`runtime/config/config.json` 只读观察）。本轮把它作为
建议配置写入 proposal，状态仍是待确认；真实调用 0 次。

### 6. 真实模型能否生成合法且目标一致的诊断计划？

未知。未执行真实调用。

### 7. E1 与 E2 能否稳定地产生合法结构化结果？

未知。未执行真实调用。fixture 与模拟 Provider 的通过只证明链路，不是模型能力证据。

### 8. 是否观察到普通评分与专项认知诊断之间的冲突？

无真实数据。E2 双轨耦合（普通评分失败连带移除 verdict）是已登记的机制限制，不是观察结果。

### 9. E2 是否出现结构合法但语义偏离的诊断计划？

无真实计划可审。审核维度已写入 `pilot-plan-review.md`。

### 10. 真实 Token、延迟及费用处于什么水平？

未测量。不填 0 冒充测量值；费用上限因此登记 `COST_LIMIT_NOT_VERIFIED`。

### 11. 是否具备开展 156 次正式主实验的条件？

不具备。缺人工标注、Provider 确认、计价规则与两级授权。

### 12. 哪些结论仍不能由三条预运行样本支持？

预运行本身也尚未执行。即使执行，3 条样本也不能支持任何准确率比较、类别分布推断或
E2 优于 E1 的结论。

## 3. 测试与工程验证

| 项 | 结果 |
|---|---|
| 实验脚本测试 | 12 文件 / 164 用例通过（`assets/test-logs/experiment-tests.txt`） |
| 定向生产测试 | 4 文件 / 142 用例通过 |
| 实验脚本类型检查 | 退出码 0 |
| `npm run build` | 成功 |
| `git diff --check` | 退出码 0 |
| 生产目录差异 | 0 行，十个生产文件逐一核对无改动 |
| 真实模型调用 | 0 |

未重跑 3183 项生产测试、未重跑 10 项语义隔离测试（任务书 §六 明确不要求）。

## 4. 验收矩阵

`acceptance-matrix.md`：G01–G05、G12 PASS；G06–G11 BLOCKED（外部条件）。

## 5. 状态登记

```
E52_B2B3_PILOT_PREPARATION_PASS

EXECUTION_PROTECTION_PASS
EVIDENCE_INTEGRITY_PASS
SOURCE_FREEZE_PASS

ANNOTATION_REVIEW_PACKAGE_READY
HUMAN_ANNOTATION_PENDING

PROVIDER_CONFIGURATION_PENDING
PILOT_COST_LIMIT_PENDING
PILOT_EXECUTION_APPROVAL_PENDING

EXTERNAL_REAL_MODEL_CALLS_ZERO
PRODUCTION_MECHANISM_UNCHANGED
B3_NOT_STARTED
```

以上状态只表示研发方完成执行保护与预运行准备，不代表人工标注已确认，也不代表真实模型调用
已获授权。

## 6. 下一步

```
ChatGPT 独立审查
→ 用户审核 48 条数据（human-review-pack.jsonl）
→ 运行 gold-freeze 生成 gold-v1
→ 用户确认 Provider / Model / 计价规则
→ 批准 12 次预运行
→ 执行真实 Pilot
→ 依据实测 Token 估算主实验费用
→ 单独批准 156 次主实验
```

## 7. 交付提交

`assets/git/delivery.txt` 记录交付提交、实际实验源码 commit/tree 与清单哈希。该文件由交付提交
之后的一次记录提交写入。
