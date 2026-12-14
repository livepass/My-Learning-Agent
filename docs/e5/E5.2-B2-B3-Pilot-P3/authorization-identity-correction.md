# 授权源码身份修正记录

## 1. 错误记录

上一轮 `pilot-results.md` 与 `acceptance-matrix.md` 写「授权、费用、源码、数据检查全部通过，唯一失败项是凭证」。这是错的。

实际预检 `PILOT_GATE` 当时有**两项**失败原因：

```
EXPERIMENT_SOURCE_FROZEN: source commit/tree does not match the authorization
PROVIDER_CONFIG_READY: no credential in the environment
```

原因：正式授权文件绑定 `e6a9075`（tree `208c7f2`），而记录授权与阻塞状态的提交 `54d28f0`（tree `9ca8ea`）在其之后，门禁逐字比较 commit/tree 必然不匹配。

我当时只读了失败项名称列表，没有读 `gate_reasons` 全文，把凭证当成了唯一原因。本轮要求「检查完整 gate_reasons，而不是仅检查失败项名称」，已按此执行。

## 2. 修正方式

采用用户指示的选项 1：不修改 `authorization.ts`，不放宽源码校验，只把授权文件的 commit/tree 重新绑定到实际执行 checkout。

| 项 | 修正前 | 修正后 |
|---|---|---|
| experiment_source_commit | `e6a9075` | `54d28f0` |
| experiment_source_tree | `208c7f2` | `9ca8ea` |
| experiment_source_manifest_sha256 | `8e569be…` | `8e569be…`（未变） |
| authorization_id | `E52-B2B3-PILOT-P3-2026-12-14` | 不变 |
| approved_max_calls | 12 | 不变 |
| approved_cost_limit | 1.32 | 不变 |
| approved_max_tokens | 59,701 | 不变 |

未新增授权额度。仓库内 `assets/authorization/pilot-authorization.json` 保持原样作为历史记录，修正后的正式授权放在仓库外：

```
$HOME/b2b3-p3-exec/pilot-authorization.json
```

## 3. 身份核对

| 项 | 值 | 与授权一致 |
|---|---|---|
| HEAD | `54d28f032743e1f8dee5c7a177f166df790851bf` | 是 |
| Tree | `9ca8eaad6b3e8d200cf62b3780ef08af818ec5db` | 是 |
| 源码清单 SHA256 | `8e569be5b61eb6f975f9b5c4c9f2a7a184909ebc2ab0dd91ff796a1a33df91e1` | 是 |
| 清单文件数 | 39 | — |
| 清单缺失文件 | 0 | — |
| 清单内未提交改动 | 0 | — |

资产哈希全部未变：

| 文件 | SHA256 |
|---|---|
| 执行配置 | `3f2ffe8a…2139` |
| 费用核验 | `6021cc74…2687` |
| Pilot 数据 | `1a0e1b22…0ac7c2` |
| Pilot 标注 | `06c04bac…1c1ad2` |
| Phase-zero | `afcac827…9101` |

## 4. 最终预检（绑定修正后授权）

| 条件 | 结果 |
|---|---|
| EXPERIMENT_SOURCE_CLEAN | true |
| EXPERIMENT_SOURCE_MANIFEST | true |
| EXPERIMENT_SOURCE_COMMIT | true |
| PILOT_DATASET_PRESENT / VALID | true |
| PILOT_REFERENCE_LABELS_REVIEWED | true |
| PROVIDER_CONFIGURATION_READY | true |
| PILOT_COST_VERIFICATION_PRESENT | true |
| PILOT_EXECUTION_AUTHORIZED | true |
| PILOT_COST_LIMIT_VERIFIED | true |
| PROVIDER_CREDENTIAL_PRESENT | **false** |
| PILOT_GATE | **false** |

完整 `gate_reasons`：

```
PROVIDER_CONFIG_READY: no credential in the environment
```

源码身份失败已消失，只剩凭证。

## 5. 执行冻结

按指示，从授权绑定到实验结束期间不提交、不改 HEAD。因此本文件与 `pilot-results.md`、`acceptance-matrix.md`、`final-report.md` 的修正都只存在于工作树，待 Pilot 完成后与执行证据一并提交。

文档不在 39 个源码清单文件内，修改它们不会影响 `EXPERIMENT_SOURCE_CLEAN` 或清单哈希，这一点已由预检 `dirty_files: []` 证实。

## 6. 未执行

凭证仍缺失，Pilot 未执行。真实调用 0 次。
