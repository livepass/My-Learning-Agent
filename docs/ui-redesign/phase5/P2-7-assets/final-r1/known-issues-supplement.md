# Final-R1 已知问题补充登记

本文件只补充 Final-R1 新观察到的问题，**不覆盖** `P2-7-assets/known-issues.md` 中的
K-01、K-02、K-03、L-01、L-02。两者合并阅读才完整。

---

## K-04 · Final-R1 首次全量运行观察到的未稳定复现失败

| 项 | 内容 |
| --- | --- |
| 编号 | K-04 |
| 状态 | **OBSERVED_NOT_REPRODUCED** |
| 首次观察 | 2026-11-28，Final-R1 全量测试第 1 次运行 |
| 首次运行汇总 | 218 文件 / 2668 用例；216 文件通过、**2 文件失败**；2665 通过 / **2 失败** / 1 跳过；742.85s |
| 代码关系 | 两次失败都在本轮**未修改**的文件中（本轮唯一生产改动是 `shell.css` 的 `overflow-y`） |
| 生产代码是否修改 | **否**（未为这两个失败改动任何代码） |

### 失败 A — 自动生成标题未持久化

```text
FAIL apps/learning-agent/src/server.learning-http.test.ts
     > learning checkpoint HTTP API
     > persists the first auto-generated title for a brand-new session
AssertionError: expected undefined to be truthy
  at server.learning-http.test.ts:140  expect(entry?.topic).toBeTruthy();
测试自身超时预算：120s
```

### 失败 B — 去重索引测试超时

```text
FAIL apps/learning-agent/src/memory/learner/acceptance-regressions.test.ts
     > dedupe index is never authoritative (G1)
     > does not trust an index whose entries were emptied
Error: Test timed out in 20000ms.
  at acceptance-regressions.test.ts:132
```

### 复跑证据

| 运行 | 命令 | 结果 |
| --- | --- | --- |
| 单独复跑这两个文件 | `npx vitest run <file A> <file B>` | **33/33 通过**（2 文件） |
| 干净全量复跑 | `npx vitest run`（Vite 已停、无浏览器） | **2667 通过 / 0 失败 / 1 跳过** |

干净全量的原始输出：`final-r1/evidence-supplement/full-suite-output.txt`。

### 根因判断

- 首次运行用时 742.85s，P2-7 同一套件为 379.97s，接近两倍；两次失败分别是
  "断言拿到 undefined" 与 "20s 超时"，形态与资源等待一致。
- 但**没有采集 CPU / 内存 / 磁盘的实测数据**，因此只能记录"环境资源竞争是**可能**原因"，
  不能确认它是根因。
- 不将这两项归入 K-03（历史基准失败是 `server.e48-workbench.test.ts` 的 provider 调用计数，
  签名不同），也不声称它们已修复。

### 处理

- 持续观察：若后续运行再次出现其中任一项，应升级为稳定失败并单独排查，不得继续标记"未复现"。
- 本轮不修改任何测试超时、不重试、不跳过。

---

## 与既有登记的关系

| 编号 | 位置 | 本轮动作 |
| --- | --- | --- |
| K-01 | `P2-7-assets/known-issues.md` | 保留，未修 |
| K-02 | 同上 | 保留，未修 |
| K-03 | 同上（历史 `server.e48-workbench.test.ts`） | 保留；本轮两次全量均未出现 |
| K-04 | **本文件** | 新增登记 |
| L-01 | `P2-7-assets/known-issues.md` | 保留（模拟 API 证据边界） |
| L-02 | 同上 | 保留（课程范围由前端 store 管理） |
