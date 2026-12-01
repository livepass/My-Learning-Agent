# 原始测试日志补交说明（F01/F02）

## 根因

`.gitignore` 第 16 行为 `*.log`。E5.2-A 的两次运行把标准输出写到了：

```text
docs/e5/E5.2-A/assets/controlled-tests/audit.log
docs/e5/E5.2-A/assets/test-logs/targeted.log
```

`git add -A` 会静默跳过被忽略的文件，因此两个日志从未进入 `fdec654` 提交；报告中的引用指向了只存在于本机工作区的路径。这不是“日志没有生成”，也不是提交遗漏。

核查命令与结果：

```text
$ git check-ignore -v docs/e5/E5.2-A/assets/controlled-tests/audit.log
.gitignore:16:*.log    docs/e5/E5.2-A/assets/controlled-tests/audit.log
```

## 处理方式

原始文件仍然存在（未被覆盖、未被重新运行），本轮以**字节级副本**提交为 `.txt`，从而不触发 `*.log` 规则，也没有全局取消 `.gitignore` 保护：

| 原始文件 | 补交副本 | 大小 | mtime | sha256 |
|---|---|---|---|---|
| `docs/e5/E5.2-A/assets/controlled-tests/audit.log` | `audit-run-original.txt` | 20080 | 2026-12-01 17:19:59 +08:00 | `e12db70bb05c5b6322cce6bdea7591a53839d83f126c6e67163535db82446e2a` |
| `docs/e5/E5.2-A/assets/test-logs/targeted.log` | `targeted-run-original.txt` | 4657 | 2026-12-01 17:22:49 +08:00 | `059eef46a8d50f87826b063287aca296254b2414edc8458cc5d80b9b8dfcf0dc` |

校验：

```bash
sha256sum docs/e5/E5.2-A/assets/controlled-tests/audit.log \
          docs/e5/E5.2-A-Final/assets/original-test-logs/audit-run-original.txt
# 两行哈希相同
```

## 日志与 JSON 的一致性

`assets/state-before-after/controlled-results.json` 是从 `audit-run-original.txt` 提取的 37 条 `E52A {...}` 观测行，可逐条回查。

## 用例数更正（F03）

| 口径 | 数值 | 说明 |
|---|---|---|
| 测试函数 | **35** | A01–A20 = 20；R01–R08 = 8（其中 6 个由参数化循环生成）；G0–G5 = 6；`G1 vs G0` = 1 |
| 日志观测行 | 37 | 35 个测试 + `G0-again`、`G1-again` 两次幂等复核；另有 1 条 `G1-G0` 汇总行 |
| 原报告“36” | 错误 | 既不等于测试函数数，也不等于观测行数 |

原始日志尾行即为权威计数：

```text
Test Files  1 passed (1)
     Tests  35 passed (35)
```

## 本轮新增日志命名

本轮所有运行都直接写入 `.txt`，不再使用 `.log`：

```text
docs/e5/E5.2-A-Final/assets/final-test-logs/
    final-verification-final.txt   # 17 个补正实验，最终通过
    targeted-tests-final.txt       # 15 文件 / 246 用例
    iteration-1.txt                # 夹具设计迭代（G1C 证据 ID 不一致）
    iteration-2.txt                # 夹具设计迭代（A20 掌握度无账本来源）
```

`iteration-*.txt` 是**实验夹具设计过程**的记录，其中的失败来自夹具/断言本身，不是生产缺陷，也不得当作被测系统失败引用。
