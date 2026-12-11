# E5.2-B2-B3 最终报告

> 本轮按任务书第十五节分为两个执行门禁。第一部分（无需真实模型）已完成；第二部分
> （正式真实模型调用）的前置条件未满足，停在该门禁之前。本报告回答第十七节的问题，
> 未验证项明确标注，不用 fixture 数字代替真实结果。

## 一、执行状态

```
PHASE_ZERO_EVIDENCE_PASS
DATASET_ANNOTATION_PENDING
REAL_MODEL_EXECUTION_NOT_AUTHORIZED

READY_FOR_REAL_MODEL_EXECUTION
EXECUTION_APPROVAL_PENDING
```

## 二、阶段零（PASS）

- M03/M05/M06 语义修正，M08 保留为 D17-2 边界；M01–M08 8/8，引文全部为真实子串。
- 七组双轨重新设计为有教学语义的组合（只考输出的 rubric 与考解释的 rubric），7/7，
  每条附 rationale。
- 同一知识点下两条真实误区（赋值自动复制 / 浅拷贝递归复制）经真实 L1 写入、教学、
  邀请、生成、冻结、作答、评分、finalize 全链路；身份链六个值完全相同。
- 四种状态各一条链，`diagnosis.misconception_id` 等于画像目标，状态 `active → active`，
  证据无 `misconception_id`。

## 三、阶段一（数据）

48 条候选样本（3 领域 × 2 误区 × 2 题 × 4 状态），12 道固定题，标注表与规范已生成，
`dataset.sha256` = `7afb952a…bcac52`。**全部 `annotation_status: pending`**，尚无人类
标注者，不能进入正式实验。

英语第二误区因与第一误区语义重叠，按任务书替换为 used to vs would 的状态动词限制。

## 四、阶段二/三（适配器与协议）

E0/E1/E2 适配器已实现并跑通 fixture 接线检查（48×3，覆盖率 100%）。E2 复用生产的
解析、资格化与推导函数，没有另写规则。指标脚本从原始日志独立重算，与实验脚本一致。

## 五、逐项回答第十七节

1. **E1 相比普通评分增加了什么能力？** 增加了目标误区描述与四类定义，并要求模型给出
   verdict 与引文。E0 只能给普通 result/score/feedback，没有专项结论。
2. **E2 相比 E1 是否有额外价值？** 未验证。fixture 无法回答，真实实验未执行。
3. **E2 是否更容易识别目标误区？** 未验证。
4. **E2 是否能区分其他知识错误？** 机制已实现（C 指标 + `other_knowledge_error`
   属性），fixture 中 E1/E2 均 0/2，不构成真实证据。
5. **E2 是否降低错误确认正确理解的风险？** 机制已实现（A 指标 + R3 的
   `material_conflict` / `incomplete_signature_support`），真实值未测。
6. **保守降级是否造成明显性能损失？** 未验证。
7. **模型生成的诊断计划质量如何？** 真实计划未生成；审核表已就绪。
8. **引文真实存在的比例？** fixture 为 100%（120/120），真实模型未测。
9. **引文语义误判率？** 未验证；需人工审核，`semantic_review: pending`。
10. **普通评分是否受到影响？** 生产普通评分未改，定向 222 例通过；真实模型三组对比
    未执行。
11. **哪个领域最好或最差？** 未验证。
12. **重复评分是否稳定？** 未验证。
13. **专项题目是否更有诊断价值？** 未验证（出题实验未执行）。
14. **真实生产完整链路是否正常？** 是（fixture，两条误区 + 四种状态全部 completed，
    身份链一致，B3 隔离保持）。
15. **额外成本是否合理？** 协议预算 270 次；真实成本待运行。
16. **失败主要来自哪个模块？** 暂无真实失败样本；归因流程已定义。
17. **当前专项诊断机制是否值得保留？** 工程上成立（单一快照、严格 Schema、确定性
    推导、恢复与隔离均已验证）；是否值得作为**产品能力**保留，取决于真实模型效果，
    本轮无法回答。
18. **是否具备进入 E5.2-B3 的研究条件？** 不具备。需要先完成人工标注、冻结数据集、
    确认 Provider 与预算，并执行 270 次真实调用。

## 六、研究结论

```
INSUFFICIENT_EVIDENCE
```

## 七、交付信息

| 项 | 值 |
|---|---|
| Branch | `feat/e52-b2-diagnostic-assessment` |
| Parent Commit SHA | `a4bcca556fec2ef31d5d0ba138efa79b78f93dbb` |
| Experiment Source Commit SHA | 本轮提交 SHA（见 `assets/git/delivery.txt`） |
| Experiment Source Tree SHA | 同上 |
| Dataset SHA256 | `7afb952a19b6f5636076a1ed49d52bbda8393f68356195717fcacfa609bcac52` |
| Experiment Config SHA256 | 待 Provider 配置冻结后计算 |
| Delivery Commit SHA | 见 `assets/git/delivery.txt` |

| 结果项 | 值 |
|---|---|
| Phase Zero Result | PASS（P0-01…P0-06） |
| Human Annotation Status | PENDING（48/48） |
| Model Identity | 未选定 |
| E0 / E0-proxy / E1 / E2 | 未执行（fixture 接线检查见 `pilot-and-wiring.md`） |
| Repeatability Result | 未执行 |
| Plan Quality Result | 未审核 |
| Quote Semantic Quality Result | 未审核 |
| Question Generation Result | 未执行 |
| Production Chain Result | PASS（fixture，真实 HTTP 子进程） |
| Cost Result | 未执行 |
| Acceptance Matrix Result | PASS 20 / FAIL 0 / NOT_VERIFIED 7 / BLOCKED 3 |
| Research Conclusion | INSUFFICIENT_EVIDENCE |

## 八、未创建 PR、未修改 main、未自动合并、未进入 E5.2-B3。
