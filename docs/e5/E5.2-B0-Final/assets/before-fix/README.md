# 修复前/后最小复现

`repro.ts` 是同一份脚本，用于对比 B0 提交与当前代码：

```bash
# 修复前：在 58e52d6 的独立 worktree 根目录执行
node --import tsx repro.ts

# 修复后：在当前分支根目录执行
node --import tsx repro.ts
```

脚本只使用公开接口（`mutateProfile`、`recordEventAndUpdateProfile`、`createLearnerTools`、
`assertMisconceptionEvidenceTarget`、`assertMisconceptionUpdateAllowed`、`resolveMisconceptionById`），
输出 `B0BEFORE {...}` 行；每次运行使用独立的 `mkdtemp` 目录并在结束时删除。

`repro-before.txt` / `../after-fix/repro-after.txt` 是两次真实运行的原始输出。
