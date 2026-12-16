# P2 Pilot 执行准备

## 1. 冻结资产核对（只读）

| 文件 | 预期 SHA256 | 实测 | 结论 |
|---|---|---|---|
| gold-v1 | `f1852afe…ffc76` | `f1852afe554e09edf0866f79ced79ed2cb04fda6a17c235765fd4ab76c3ffc76` | 一致 |
| 正式人工标注 | `b23f3d8e…41fc5b` | `b23f3d8e651f4ce6258af3925f92f78d8ff64a61a8d4a9f11d5c694b1a41fc5b` | 一致 |
| Rubric 修订 | `906b8f2b…fa55e6` | `906b8f2bd4549b764b2bf52b794b828688e2c45c9d2c20d208ebdf131efa55e6` | 一致 |
| Pilot 数据 | `1a0e1b22…0ac7c2` | `1a0e1b22cecc58fa343001ee3aa04bb93ab739ec611693189beef3e72f0ac7c2` | 一致 |
| Pilot 参考标签 | `06c04bac…1c1ad2` | `06c04bacc6b1aa574ff115e3173d5d0593757ef2c504ad433db0c9eb741c1ad2` | 一致 |

- gold-v1：48 样本 / 48 case / 12 题 / 6 误区 / 3 领域。
- Pilot：3 样本 / 3 题 / 3 领域。
- 重叠：题目 0、case 0、作答 0。

未修改、未重新冻结任何数据。

## 2. 路径参数化

P1 的预检脚本写死 P1 目录。P2 改为全部可传参，默认指向 P2：

```
--dataset --annotations --config --authorization --cost-verification
--phase-zero --run-dir --ledger-dir --run-id --out
```

runner 已支持同名参数（`--config`、`--authorization`、`--cost-verification`、`--run-dir`、`--ledger-dir`、`--dataset`、`--annotations`）。预检报告记录实际使用的每个绝对路径，便于与授权核对。

## 3. 预检结果

在**已提交**的源码上运行（身份见 `assets/git/delivery.txt`）：

| 条件 | 结果 | 说明 |
|---|---|---|
| EXPERIMENT_SOURCE_CLEAN | true | 工作树无未提交清单文件 |
| EXPERIMENT_SOURCE_MANIFEST | true | 覆盖全部清单文件，无缺失 |
| EXPERIMENT_SOURCE_COMMIT | true | 提交后回填 |
| PILOT_DATASET_PRESENT | true | 3 samples / 3 questions |
| PILOT_DATASET_VALID | true | no errors |
| PILOT_REFERENCE_LABELS_REVIEWED | true | 3/3 PILOT_REFERENCE_LABEL |
| PROVIDER_CONFIGURATION_READY | true | bailian / qwen3.8-flash / max_completion_tokens 4000 |
| PROVIDER_CREDENTIAL_PRESENT | **false** | `B2B3_MODEL_API_KEY` absent |
| PILOT_COST_VERIFICATION_PRESENT | true | ceiling 0.03 USD |
| PILOT_EXECUTION_AUTHORIZED | **false** | pending |
| PILOT_COST_LIMIT_VERIFIED | **false** | 未绑定 |
| PILOT_GATE | **false** | 仅因上述三项 |

`ready_for_real_calls: false`。剩余失败项全部是外部条件。

## 4. 授权后的执行命令

提交并获批准后，用以下命令运行（路径与授权一致）：

```powershell
node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts --provider live --stage pilot --run-id pilot-real --dataset docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl --annotations docs/e5/E5.2-B2-B3-Pilot/assets/annotations/pilot-annotations.jsonl --config docs/e5/E5.2-B2-B3-Pilot-P2/assets/configurations/pilot-execution-config.json --authorization docs/e5/E5.2-B2-B3-Pilot-P2/assets/authorization/pilot-authorization.json --cost-verification docs/e5/E5.2-B2-B3-Pilot-P2/assets/authorization/pilot-cost-verification.json --run-dir docs/e5/E5.2-B2-B3-Pilot-P2/assets/runs/pilot-real --ledger-dir docs/e5/E5.2-B2-B3-Pilot-P2/assets/call-ledger/pilot-real --pilot-reference-labels --cost-limit-verified
```

不使用默认 `candidate-3` 路径，不使用测试专用源码身份，不默认 `--resume-after-stop`。

## 5. 停止条件（已实现）

- 授权状态、任一绑定字段变化 → 下一次请求前停止（F04–F06）。
- 费用核验文件变化 → 停止（F05）。
- 调用数达到 12 → 停止。
- 累计预留超过费用上限 → 停止（F08）。
- 凭证无效 / 模型不存在 → 立即停止（`isFatalConfigurationStatus`）。
- 返回模型与批准不一致 → 停止（F10）。
- 连续 5 次失败 → 停止并持久化 `stopped.json`。
- 证据完整性异常 → 拒绝恢复（P1 已实现）。

单个计划或评分失败按冻结协议记录，不自动重试。
