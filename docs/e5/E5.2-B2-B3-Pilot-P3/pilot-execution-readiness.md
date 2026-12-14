# P3 Pilot 执行准备

## 1. 冻结资产

| 文件 | SHA256 | 结论 |
|---|---|---|
| gold-v1 | `f1852afe…ffc76` | 未变 |
| 正式人工标注 | `b23f3d8e…41fc5b` | 未变 |
| Rubric 修订 | `906b8f2b…fa55e6` | 未变 |
| Pilot 数据 | `1a0e1b22…0ac7c2` | 未变 |
| Pilot 标注 | `06c04bac…1c1ad2` | 未变 |

## 2. P3 资产

| 项 | SHA256 |
|---|---|
| 执行配置 | `3f2ffe8a828291498693d83544a60585ea0773a807a1fbdd394525a301bc2139` |
| 费用核验 | `6021cc743ae3d99f1b750ecfba25e6827f7626a9b9ce8385d6239acc95fd2687` |

## 3. 预检

提交前运行：`EXPERIMENT_SOURCE_CLEAN` 为 false（改动未提交），其余代码/材料检查通过；凭证、授权、费用绑定三项外部条件失败。提交后重跑，源码项应为 true。

## 4. 授权后命令

```powershell
node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts --provider live --stage pilot --run-id pilot-real --dataset docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl --annotations docs/e5/E5.2-B2-B3-Pilot/assets/annotations/pilot-annotations.jsonl --config docs/e5/E5.2-B2-B3-Pilot-P3/assets/configurations/pilot-execution-config.json --authorization docs/e5/E5.2-B2-B3-Pilot-P3/assets/authorization/pilot-authorization.json --cost-verification docs/e5/E5.2-B2-B3-Pilot-P3/assets/authorization/pilot-cost-verification.json --run-dir docs/e5/E5.2-B2-B3-Pilot-P3/assets/runs/pilot-real --ledger-dir docs/e5/E5.2-B2-B3-Pilot-P3/assets/call-ledger/pilot-real --pilot-reference-labels --cost-limit-verified
```

## 5. 停止条件

- 授权任一绑定字段变化（含 `approved_max_tokens`）。
- 费用核验文件变化。
- 调用数达到 12。
- Token 预留或费用预留超限。
- 403 `AllocationQuota.FreeTierOnly`。
- 凭证无效、模型不存在、返回模型不符。
- 连续 5 次失败。

## 6. 未执行

真实模型调用 0 次。授权仍为 pending。
