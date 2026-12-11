# B1 权威机制回归

原始数据：`assets/targeted-tests/targeted.txt`、`assets/full-suite/full-suite-maxworkers2.txt`。

## 1. 四套件

| 套件 | 用例 | 结果 | 本轮是否改动 |
|---|---|---|---|
| `server.e52-b1-verification.test.ts` | 10 | 通过 | 否 |
| `e52-b1f-specialized.test.ts` | 9 | 通过 | 否 |
| `e52-b1f-repro.test.ts` | 5 | 通过 | 否 |
| `server.g11-commit-boundary.test.ts` | 4 | 通过 | 否 |

合计 28/28。`git status --porcelain` 对这五个 B1 文件（含 `e52-b1-targets.test.ts`）
为空。

## 2. 覆盖的权威语义

- 误区身份来自服务端（`misconception_id` 不可由模型或客户端提供）；
- 只有完成的教学轮次才产生正式邀请；
- 同知识点 M1/M2 不可替换；
- 生成期间切换目标 → 409 `repair_target_changed`，不提交题目；
- 课程归档期间 → 409 `course_mismatch`；
- G11 会话归档竞态；
- 幂等重放。

## 3. 全量中的 B1 用例

`--maxWorkers=2` 全量运行中四个套件同样全绿：

```
✓ e52-b1f-specialized.test.ts (9 tests) 43260ms
✓ server.e52-b1-verification.test.ts (10 tests) 21141ms
✓ e52-b1f-repro.test.ts (5 tests) 14946ms
✓ e52-b1-targets.test.ts (17 tests) 740ms
```

（`server.g11-commit-boundary.test.ts` 4 例亦通过，见 `full-suite-maxworkers2.txt`。）

## 4. 结论

S01/S02 的修改没有触碰 B1 的权威路径：目标解析、邀请产生、生成期提交保护、
课程/会话归档保护与幂等语义均保持不变。
