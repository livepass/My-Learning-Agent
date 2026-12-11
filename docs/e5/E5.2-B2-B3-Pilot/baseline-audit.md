# 基线与范围

## 1. 仓库与分支

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/livepass/My-Learning-Agent` |
| 分支 | `feat/e52-b2-diagnostic-assessment` |
| R2.1 最新记录提交（本轮父提交） | `14c6c1160dbf4cb3ae33e23045634ea30801678a` |
| R2.1 实际实验源码 | `648a655ad22b7c7bac5d36a56bbf946d300fef30` |
| R2.1 源码 tree | `8aed69cd952ae828461bf16be878b471a7d6eea1` |
| R2.1 源码清单 SHA256 | `0d769c2edc88a0dd7199e479ff5fefa2a8095b3dc1e3b943987fc41a381fbbe2` |
| R2.1 交付提交 | `fe655ed88278741592cdedc0823672cc322bbb60` |
| 远程 main（本轮开始时实测） | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb` |

开始前实测：`git rev-parse HEAD` = `14c6c11…`，工作树干净，`origin/main` 仍为 `f68f29a`，未变化。

## 2. 本轮做了什么

| 阶段 | 内容 | 真实模型调用 |
|---|---|---:|
| P0 | 遗留执行保护最小修正（预算口径、调用顺序、完整响应、完整性校验、标注与费用门禁、停止持久化） | 0 |
| P1 | 人工审核材料、Pilot 参考标签、Provider 配置建议、费用估算、预检报告、冻结脚本 | 0 |
| P2 | 真实模型预运行 | **未执行**（需要用户单独批准 12 次调用） |

## 3. 允许修改与禁止事项的落实

只修改了实验适配层：

```
scripts/b2b3/accounting.ts      新增  预算与恢复口径
scripts/b2b3/response.ts        新增  完整 Provider 响应记录
scripts/b2b3/integrity.ts       新增  证据完整性校验
scripts/b2b3/runner.ts          修改  调用顺序、恢复、停止、授权复核
scripts/b2b3/authorization.ts   修改  标注门禁、Pilot 标签、费用校验
scripts/b2b3/tasks.ts           修改  完整响应持久化与离线恢复
scripts/b2b3/plan-freeze.ts     修改  计划记录自封哈希
scripts/b2b3/args.ts            修改  pilot / test 阶段覆盖
scripts/b2b3/stages.ts          修改  test 阶段仅限回环
scripts/b2b3/arms.ts            修改  ProviderReply 增加传输字段
scripts/b2b3/run-state.ts       修改  结果文件枚举
scripts/b2b3/source-manifest.ts 修改  清单加入新模块
scripts/e52-b2b3-experiment.mts 修改  --resume-after-stop / --pilot-reference-labels / --cost-limit-verified
scripts/e52-b2b3-metrics.mts    修改  篡改结果不再计为有效
scripts/e52-b2b3-pilot-preflight.mts  新增
scripts/e52-b2b3-gold-freeze.mts      新增
scripts/b2b3/__tests__/p0.test.ts     新增
```

未修改：`apps/`、`electron/`、`packages/` 下任何文件（`git diff --numstat 0c65bc7` 十个生产文件全为 0）。未改 main、未建 PR、未自动合并、未重跑 3183 项生产测试。

## 4. 证据

- `assets/test-logs/production-diff.txt`：生产目录差异 0 行
- `assets/test-logs/git-diff-check.txt`：`git diff --check` 退出码 0
- `assets/git/baseline.txt`、`assets/git/delivery.txt`
