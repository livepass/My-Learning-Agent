# 证据资格流转（文本图）

```text
模型输出一条判定
  { indicator_id, judgment, form, quote? }
          │
          ▼
  ┌───────────────────────────────────────────┐
  │ form = not_observed ?                     │
  │   带引文 或 form≠not_observed → REJECT    │
  │   否则 → provenance = none                │
  └───────────────────────────────────────────┘
          │ judgment ∈ {supported, contradicted}
          ▼
  ┌───────────────────────────────────────────┐
  │ form = verbatim_quote                     │
  │   quote 为空            → REJECT          │
  │   quote > 200 字符      → 降级 none        │
  │   quote ∉ attempt.answer → 降级 none       │
  │   否则                  → qualified       │
  └───────────────────────────────────────────┘
          │
  ┌───────────────────────────────────────────┐
  │ form = semantic_paraphrase / model_inference │
  │   带引文 → REJECT                         │
  │   否则   → weak                           │
  └───────────────────────────────────────────┘

只有 qualified 能：
  · 满足 required 组
  · 满足 signature 组
  · 计入 positive_progress
```

八种情形（D17）：

```text
1 引文真 + 语义对      → qualified      → 正常判定
2 引文真 + 语义读反    → qualified      → 错误诊断（能力边界）
3 引文不存在           → none（降级）
4 paraphrase 规避      → weak           → 不触发 signature
5 跨作答引用           → none（降级）
6 只有推断             → weak           → 不触发
7 not_observed + 引文  → REJECT
8 引文超长             → none（降级）
```
