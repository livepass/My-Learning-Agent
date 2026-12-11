# `positive_progress` 的来源（文本图）

```text
已资格化的判定（qualified judgments）
  { indicator_id, side, judgment, provenance }
                │
                ▼
      ┌──────────────────────────────────────────┐
      │ side === "correct_understanding" ?       │
      │   否 → 丢弃（误区侧永不产生进展）        │
      └──────────────────────────────────────────┘
                │ 是
                ▼
      ┌──────────────────────────────────────────┐
      │ judgment === "supported" ?               │
      │   否（contradicted / not_observed）→ 丢弃 │
      └──────────────────────────────────────────┘
                │ 是
                ▼
      ┌──────────────────────────────────────────┐
      │ provenance === "qualified" ?             │
      │   否（weak：paraphrase / inference）→ 丢弃│
      └──────────────────────────────────────────┘
                │ 是
                ▼
      ┌──────────────────────────────────────────┐
      │ 所属组 purpose ∈                          │
      │   { required_correct_understanding,       │
      │     supporting_correct_understanding } ?  │
      │   否（不属于任何组 / signature 组）→ 丢弃 │
      └──────────────────────────────────────────┘
                │ 是
                ▼
        计入 positive_sources
                │
                ▼
   positive_progress = positive_sources.length > 0
```

## 四种被丢弃的情形（各有定点用例）

| 丢弃原因 | 用例 |
| --- | --- |
| 误区侧（不论属不属于组） | R01（`m_aux` 不属于任何组）、R03（`m_sig` 属于 signature 组） |
| `contradicted` | R08、D15 |
| weak（paraphrase / inference） | R06、D17-4、D17-6 |
| 不属于正确组 | R01 |

## 保留的两种情形

| 情形 | 用例 |
| --- | --- |
| 必要正确组内 qualified supported | R02（只满足一个必要组）、R05（两个都满足） |
| 辅助正确组内 qualified supported | R07 |
