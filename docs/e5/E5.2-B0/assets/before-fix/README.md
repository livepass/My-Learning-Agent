# 修复前证据（只读）

本目录文件来自 E5.2-A-Final 的原始运行，**未在本轮重写或替换**：

| 文件 | 来源 | sha256 |
|---|---|---|
| `identity-ID01-ID08-before.txt` | `docs/e5/E5.2-A-Final/assets/final-test-logs/final-verification-final.txt` | `1dd1b99381d8cf1a499d5300166060fc3b86eb2587f708b09bf9312b183b349d` |
| `ID01-ID08-before.json` | `docs/e5/E5.2-A-Final/assets/identity-collision/ID01-ID08.json` | `c061526a0ab6ebb41d09bd570a54c5a99cbe7481861a7b90c1adcd4156e58ad8` |

（与来源文件逐字节相同，可用 `sha256sum` 复核。）

它记录的是旧实现的实际行为：

```text
ID02 不同知识点同描述 → 1 条
ID03 不同课程同描述   → 1 条，课程 B 作用域 0
ID04/ID05/ID06        → 规范化/截断碰撞，1 条
ID08 课程 B           → 0 条
```

修复后的对照在 `../after-fix/`，实验代码在 `apps/learning-agent/src/e52-a-final-verification.test.ts`（断言已改为正确契约，Git 历史保留旧断言）。
