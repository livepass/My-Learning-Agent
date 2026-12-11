# 公共 API 与前端投影

原始数据：`assets/browser/browser-summary.json`、`assets/browser/browser-run.txt`、
7 张截图；`server.e52-b2b2-e2e.test.ts`；`PracticeDiagnosis.test.tsx`（8 例）。

## 1. 公开投影

服务端只向浏览器返回：

```ts
{ verdict, learner_summary }
```

e2e 断言 `Object.keys(diagnosis).sort()` 恰为 `["learner_summary","verdict"]`；
公开状态序列化后不含 `answer_sha256`、`c_assign`、`diagnostic_plan`。

浏览器 W15 抓取页面实际收到的全部 `/learning` JSON 响应，逐个检查不含
`diagnostic_plan`、`answer_sha256`、`positive_sources`、`satisfied_groups`、指标 id、
`incomplete_signature`、`misconception_id`、`basis`。

## 2. 18 项浏览器验收

| 编号 | 检查 | 结果 |
|---|---|---|
| W01 | 验证题显示冻结目标 | PASS |
| W02 | 作答前不泄漏计划/指标/哈希 | PASS |
| W03 | 作答评分后出现两个独立区块 | PASS |
| W04 | 结论展示遵循映射表 | PASS |
| W05 | 评分后无内部身份字段 | PASS |
| W06 | 记录后两个区块都在 | PASS |
| W07 | 误区作答显示 `misconception_present` | PASS |
| W08 | 普通题无诊断块 | PASS |
| W08b | 关键组不完整显示 `partial_understanding` | PASS |
| W09 | 深色主题两个区块可读 | PASS |
| W10 | 390px 两个区块在视口内 | PASS |
| W11 | 刷新后冻结目标仍在（服务端持久化） | PASS |
| W12 | 记录后分数与诊断保持分离 | PASS |
| W13 | 评分失败保留作答且无诊断 | PASS |
| W15 | 公开网络响应不泄漏内部诊断数据 | PASS |
| W16 | 不同作答不串诊断 | PASS |
| W17 | 切换会话清空上一份诊断 | PASS |
| W14 | 全程无页面错误 | PASS |

18/18 通过，0 失败，退出码 0。截图：正确理解、误区、普通练习、部分理解、深色、
390px、评分失败。

## 3. 结论映射

`PracticeDiagnosis` 只渲染服务端给出的 `verdict` 与 `learner_summary`；四种结论各自
的文案与 `design.md` 的语义 token 一致。深色与窄屏均由主题变量控制，未新增裸色值。

## 4. 未验证

真实模型生成的自然措辞在 UI 中的长度、可读性与教学效果未验证（见
`known-limitations.md`）。
