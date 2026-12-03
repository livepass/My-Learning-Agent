# Seal 证据索引

本目录保留本轮新增的原始证据。A/V/Q/E 与 C01/C02/C04/C05 的独立验证复用上一轮审查材料，未重复执行。

```text
assets/git/git-tree-verification.txt     PR #32 合并、tree、diff、后续提交
assets/non-stream/review-n.mjs           N01–N05 独立脚本
assets/non-stream/n-results.json         N01–N05 原始结果
assets/concurrency/c03-recheck-full.json 本轮 C03 复核（含新请求对照）
assets/concurrency/c03-recheck.stderr.txt 运行 stderr
```

复用证据（上一轮独立审查，候选 `c6cf744`，与 main tree 相同）：

```text
docs/e5/E5.2-B1-Final-Review/assets/reproduction/f01-results.json   A01–A10
docs/e5/E5.2-B1-Final-Review/assets/reproduction/baseline-results.json 父提交 R01–R05
docs/e5/E5.2-B1-Final-Review/assets/reproduction/http-results.json  V/Q/C 独立 HTTP
docs/e5/E5.2-B1-Final-Review/assets/browser/browser-run.txt         浏览器 8/8
docs/e5/E5.2-B1-Final-Review/assets/tests/full-suite-review.txt     独立全量
docs/e5/E5.2-B1-Final-Review/assets/typecheck/*.txt                 前后端 tsc
docs/e5/E5.2-B1-Final-Review/assets/build/build-review.txt          生产构建
```

说明：上一轮审查材料未提交 git；本轮 Seal 报告中的关键结论均在本目录保留原始输出，可独立复核。未修改 `docs/e5/E5.2-B1-Final/` 的历史验收证据。
