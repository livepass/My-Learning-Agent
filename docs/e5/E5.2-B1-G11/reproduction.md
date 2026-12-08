# G11 修复前复现（T03 / R01–R04）

## 1. 环境与确定性

- 独立数据目录（`mkdtemp`），真实生产 HTTP 入口，确定性 fixture Provider。
- 屏障方式：Provider 收到含「出题助手」的生成请求后**挂起 SSE 响应**，测试侧完成归档后再释放；无随机 sleep、无时序猜测。
- L1 画像由子进程走真实 `mutateProfile` / `recordEventAndUpdateProfile` / `createLearningEvent` 播种，非手写对象。
- 复现脚本：`assets/reproduction/g11-http.mjs`
- 修复前原始结果：`assets/reproduction/g11-before.json`
- 修复后原始结果：`assets/reproduction/g11-after.json`

## 2. 修复前结果（`c6cf744` + 本分支未修改生产代码时的基线）

| 编号 | 场景 | 归档 | 生成响应 | 题目数 | 判定 |
|---|---|---|---|---|---|
| R01 | 正式验证题：生成期间归档会话 | 200 | **200** | **1** | 缺陷复现 |
| R02 | 普通题目：生成期间归档会话 | 200 | **200** | **1** | 缺陷复现 |
| R03 | 先提交后归档；再发新请求 | 200 | 新请求 **409 `session_archived`**；重放 409；题目保留 1 | 1 | 合法历史保留 |
| R03b | 先出题（200）后归档 | 200 | — | 1 | 合法历史保留 |
| R04 | 生成后复查与持久化之间的静态 | — | 复查通过后才进入持久化；归档与持久化无共享边界 | — | 缺陷结构确认 |

R01 关键字段：

```json
"R01": {
  "archive": 200, "status": 200, "error": null,
  "record": { "questions": 1, "exposures": 0, "attempts": 0,
              "revision": 2, "step": "awaiting_answer",
              "frozen_target": "misc_v2_6fa0fa…" },
  "profile": { "delta_refs": 0 }, "events": { "delta": 0 }
}
```

R03 对照：

```json
"R03": {
  "first": { "status": 200, "created": true }, "archive": 200,
  "fresh": { "status": 409, "error": "session_archived" },
  "replay": { "status": 409, "error": "session_archived" },
  "record": { "questions": 1 }
}
```

结论：同一归档状态下，**旧请求写入 1 题（200）**，而**新请求被 409 拒绝**。归档本身已生效；缺陷在异步复查/提交资格。

## 3. 修复后结果（本分支）

| 编号 | 归档 | 生成响应 | 题目数 | 判定 |
|---|---|---|---|---|
| R01 | 200 | **409 `session_archived`** | **0** | 已修复 |
| R02 | 200 | **409 `session_archived`** | **0** | 已修复 |
| R03 | 200 | 新请求 409；重放 409；题目保留 1 | 1 | 合法历史不变 |
| R03b | 200 | 出题 200 后归档，题目保留 1 | 1 | 合法历史不变 |

R01 修复后：

```json
"R01": {
  "archive": 200, "status": 409, "error": "session_archived",
  "record": { "questions": 0, "exposures": 0, "attempts": 0,
              "revision": 1, "step": "conversation", "frozen_target": null },
  "checkpoint": null,
  "profile": { "delta_refs": 0 }, "events": { "delta": 0 }
}
```

记录 revision 保持 1、step 保持 `conversation`、无题目、无冻结目标、画像与事件零增量：被拒绝的旧请求未留下任何持久化副作用。

## 4. 与 B1-Final-Review 基线的一致性

独立审查目录 `docs/e5/E5.2-B1-Final-Review/assets/reproduction/http-results.json` 记录的 C03 修复前结果（`status: 200, questions: 1`）与本轮 R01/R02 一致；本轮补充了普通题目路径（R02）与合法顺序（R03/R03b）的显式证据。
