# PR #32 合并与 Git Tree 核查

原始命令与输出：`assets/git/git-tree-verification.txt`。

## 核查结果

```text
origin/main                               b9f81d82d78829131871ca368b25a4ce304cfa27
origin/main^{tree}                        53f723eda9afbdc5cda056cbb920ada1753a15b6
candidate c6cf744^{tree}                  53f723eda9afbdc5cda056cbb920ada1753a15b6
merge b9f81d8^{tree}                      53f723eda9afbdc5cda056cbb920ada1753a15b6
git diff --exit-code candidate merge      exit 0
```

merge commit 父提交：

```text
b9f81d8 6ee663d1cff054e5832a80a8b4c111324f431a8f c6cf7443809339c064d339fde27de2d678df169d
```

即 `b9f81d8` = 封存基准 `6ee663d` + 候选 `c6cf744` 的 merge，提交信息：

```text
Merge pull request #32 from livepass/feat/e52-b1-trusted-misconception-target
```

## 检查项

| 检查 | 结果 |
|---|---|
| PR #32 已合并 | 是；merge commit 明确引用 #32 |
| 合并内容与候选一致 | 是；tree 相同，`git diff --exit-code` 为 0 |
| Git Tree SHA 一致 | 是；三者均为 `53f723e…` |
| 额外未验收生产变更 | 无；`b9f81d8..origin/main` 为空 |
| main 是否被直接推送 | 否；main 尖端是 merge commit，父提交为封存基准与候选 |
| 后续提交是否属于 B1 | 无后续提交 |

## 结论

PR #32 的合并是候选内容的原样合并，没有夹带额外生产变更。当前 main 的 B1 内容可以绑定到候选 `c6cf744` / tree `53f723e` 进行审查。

注意：内容一致不等于验收通过。合并后的 main 仍包含上一轮独立验收发现的 C03 缺陷（见 `seal-report.md` 第 5 节），因此封存状态为 `E52_B1_SEAL_NOT_PASS`。
