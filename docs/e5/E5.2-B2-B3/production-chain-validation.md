# 真实生产链路验证（无真实模型）

原始数据：`assets/phase-zero/authority-isolation.json`、`assets/phase-zero/authority-chain-{1,2}.json`。

## 1. 链路

用真实子进程 + 真实 HTTP，确定性 fixture Provider：

```
L1 画像 + 事件账本（真实写入路径）
  → 教学轮次 POST /api/chat/stream（真实完成）
  → 邀请 GET /learning/repair-target
  → 接受 POST /learning/repair-target
  → 生成 POST /learning/questions/generate（intent=misconception_verification）
  → 冻结 questions[0].diagnostic_plan
  → 作答 POST /learning/attempts
  → 评分 POST /learning/attempts/:id/evaluate（一次评分调用）
  → finalize POST /learning/attempts/:id/finalize
```

## 2. 两条真实误区

| 目标 | 描述 | verdict | stage | 画像状态 |
|---|---|---|---|---|
| M1 | 认为赋值会自动复制对象 | `correct_understanding` | completed | active → active |
| M2 | 认为浅拷贝会递归复制所有嵌套对象 | `misconception_present` | completed | active → active |

身份链（每条链六个值完全相同）：

```
profile → teaching_offer → pending_repair_target → repair_target
        → diagnostic_plan → assessment.diagnosis
```

## 3. 四种状态

`correct_understanding` / `partial_understanding` / `misconception_present` /
`insufficient_evidence` 各一条链，全部以 M1 为目标，`diagnosis.misconception_id`
等于画像目标，证据无 `misconception_id`，`kind` 为 `application`。

## 4. 隔离数据目录

全部在 `mkdtemp` 创建的临时目录；结束后 `realpath` 检查父目录是 `tmpdir()` 且前缀为
`inno-b2b3-http-` 才删除。未读写任何真实学习者档案。

## 5. 未覆盖

真实模型下的出题与评分链路（需授权后执行，`question-generation-quality.md`）。
