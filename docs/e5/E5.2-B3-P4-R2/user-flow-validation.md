# 用户流程验证

本文件区分「已被自动化验证的流程」与「未执行的流程」，不把一层的结果写成另一层的结论。

## 1. 目标流程（方案 A）

```
active
→ 针对性教学
→ 第一次独立正确
→ repairing 1/2
→ 刷新页面 / 重启后端
→ 打开学习档案
→ 点击继续针对性验证
→ 生成第二道不同题目
→ 第二次独立正确
→ 出现关闭建议
→ 暂不确认 → 重新查看
→ 确认修复
→ resolved
→ 后续针对性复核
```

## 2. 各层验证状态

| 层 | 状态 | 依据 |
| --- | --- | --- |
| 规则层（折叠 / 周期 / 检查点） | PASS | `misconception-fold`、`repair-cycle`、`repair-continuation` 单元测试 |
| 路由层（HTTP） | PASS | `server.e52-b3p4-user-loop.test.ts`（11 例，真实路由 + 确定性本地 provider） |
| 组件层（卡片 / 导航） | PASS | `MisconceptionCard.test.tsx`（16 例）、`navigation.test.ts`（34 例） |
| 浏览器层（真实前端 + 真实后端） | NOT_RUN | 本轮未执行截图级验收 |
| 桌面层（Electron 安装后） | NOT_RUN | 属 E5.3-A |

## 3. 关键约束的落点

| 要求 | 实现位置 |
| --- | --- |
| 正式验证必须 `intent=misconception_verification` + 服务端 `offer_id` | `MisconceptionsSection.tsx` 的 `continueRepair` |
| 不允许前端构造 offer_id | 仅回传 `getRepairContinuation` 返回的服务端句柄 |
| resume_question / resume_attempt 不重复出题、不重复提交 | 只 `openSession` + 导航，不调用 `generate` |
| finish_other_question 不覆盖原题 | 只提示并导航到原会话 |
| 会话暂停时说明原因 | `session_paused` 分支 |
| 刷新后恢复原会话 | `verification_resume` 深链接 |
| 重复点击不重复出题 | `inFlightRef` 同步守卫 + `busy` |
| 策略 off / 已归档 / 归档损坏 / 旧周期不提供入口 | 服务端 `unavailable` + 前端按 reason 翻译 |

## 4. 未执行与原因

- **浏览器确定性验收**：需要同时启动前端 dev server、隔离后端与本地模拟 provider，并逐步截图。本轮未执行，因此不宣称「通过正常用户界面完成」。
- **真实模型验收**：任务明确预算为 0，不得调用真实 API。

## 5. 截图证据

本轮无新增脱敏截图。E5.3-A 的桌面验收会补齐界面级证据。
