# 证据组关系（文本图）

以 Python 浅拷贝 M1 计划为例：

```text
correct_understanding_indicators          misconception_indicators
  c_outer  外层是新对象                     m_recursive  内层也被复制
  c_inner  内层仍共享                       m_derive     由“内层独立”推出错误结果
  c_predict 正确预测修改结果

evidence_groups
  ┌──────────────────────────────────────────────┐
  │ g_outer   required_correct_understanding      │
  │           any: [c_outer]                      │
  ├──────────────────────────────────────────────┤
  │ g_inner   required_correct_understanding      │
  │           any: [c_inner]                      │
  ├──────────────────────────────────────────────┤
  │ g_predict supporting_correct_understanding    │
  │           any: [c_predict]                    │
  ├──────────────────────────────────────────────┤
  │ g_signature misconception_signature           │
  │           any: [m_recursive]                  │
  └──────────────────────────────────────────────┘

判定
  all_required_satisfied = g_outer ∧ g_inner
  signature_satisfied    = g_signature
  positive_progress      = 任一 qualified supported（含 g_predict）
```

组间关系：

```text
required 组  ──AND──>  all_required_satisfied
signature 组 ──OR───>  signature_satisfied
supporting 组 ──────>  positive_progress（不直接决定 verdict）

m_derive 不属于任何组：它只被记录，不触发判定。
```

硬约束：

```text
一个指标只属于一个组
组目的必须与指标侧别一致
至少一个 required 组 + 至少一个 signature 组
```
