# Alpha.5 宿主回执后的界面整改

准备分支 `prep/e53-a-host-learnspace`，基线 `6bddc889b8a809bfb88d530f7d4ce4259d2e1290`，界面及测试提交 `0cd01d0ac7b58fd64c2d715b4fa4a0c848516347`。本轮离线工程验证 PASS，E5.3-A 整体 PARTIAL。见 [宿主回执复核](host-review.md) 和 [独立 Windows 验收表](independent-windows.md)。

## 变更与验证范围

| 现象 | 修复及判据 | 尚待安装版确认 |
| --- | --- | --- |
| 练习题显示 Python 围栏 | 练习卡和学习侧栏共用 QuestionPrompt。只解析独占一行、首尾配对的三反引号，允许简单语言标记。文字和代码都只用 React 文本节点。覆盖混排、多段、缩进、未闭合文本、HTML 和链接。冻结样题，核对提交中会话、题号、版本、作答和修订号，不传改写题干。未改指纹和评分逻辑 | U01 窄窗、滚动、实际作答 |
| 全部课程的两条“变量”都显示 general | 全课程知识状态及薄弱项根据现有课程表的 course_id 显示名称，区分未归类和已绑定但查不到的课程。测试两条同名状态、不同顺序、28% 与 4%、切换与单课。未写回档案 | U02 真实窗口、单课筛选与返回 |
| 空会话显示存储文件名 | 会话显示函数识别无显式主题、零消息且标题等于 .jsonl 标识的占位，使用既有本地化名称。验证原 ID 导航、用户命名、非空会话。未改解析、标识或存储路径 | U03 各入口及重启 |

基于主题变量计算的浅色 / 深色文字对比度分别为练习代码 14.95 / 9.63，课程标注 9.39 / 7.65，均高于 4.5。组件及样式断言不能证明真实 Windows 下的视觉效果。

## 实测

每次创建不同的空合成根，仅保留系统命令所需的环境变量。子进程 HOME、USERPROFILE、APPDATA、LOCALAPPDATA、TEMP、TMP、TMPDIR、INNO_HOME、INNO_DATA_DIR、XDG 目录全部指向独立位置，启动前检查 Node 主目录和临时目录。使用已安装依赖、CI、回环代理限制和离线 npm。没有加载真实旧资料或模型凭据，真实模型调用 0，未启动或安装桌面程序。

在上述隔离环境中的仓库根执行。首轮定向测试后加强了提交载荷与主题断言，第二轮包括定向覆盖，不合并计数。

```powershell
node node_modules/vitest/vitest.mjs run --maxWorkers=2 PracticeQuestionCard.test.tsx LearnContextPanel.test.tsx ProfilePage.courses.test.tsx LearnSessionRow.test.tsx PracticePage.test.tsx TodaySessions.test.tsx
node node_modules/vitest/vitest.mjs run --maxWorkers=2 PracticeQuestionCard.test.tsx LearnContextPanel.test.tsx LearnContextSheet.test.tsx ProfilePage.courses.test.tsx LearnSessionRow.test.tsx LearnStartPanel.test.tsx PracticePage. TodaySessions.test.tsx TodayPage. LearnPage. SettingsPage.archived.test.tsx KnowledgeList. WeakKnowledgeSection.test.tsx LearnerProfilePanel. KnowledgeDraftGuard. CodeTheme.test.tsx theme-store.test.tsx sessions-store.test.ts learning-store.test.ts server.e51-r1-action-gate.test.ts question-service.test.ts answer-service.test.ts
npm.cmd run build
```

| 检查 | 结果 | 构建父目录下本地日志及 SHA-256 |
| --- | --- | --- |
| 初次定向 | 6 文件，152 通过，0 失败，72.84 s | `ls-ui-e941e543066f4f0d90b77b2dc00713e0/accept.log` · `a9ba7990e6c1b86f1f07ec1fcf25736810b78c2364c32858d4139dadcd4a29d8` |
| 最终扩展回归 | 34 文件，696 通过，0 跳过，0 失败，252.76 s | `ls-ui-1bf2e6315ea448559ec24b3904edeb24/accept.log` · `a4b7a191deaf69db6043407d023bc22fbe32d58cdc0ec6204d91996312b437ad` |
| 项目构建 | 后端 tsc、前端 tsc 及 Vite 成功，退出码 0 | `ls-ui-ba6d80d426be41abba51404ef82fc571/build.log` · `90116efcee19c8ed104b64dbf4ebe91c57073999dda38b30913533d0032ae3d1` |

本轮未运行全仓测试、独立 Windows 生命周期、双课非空误区实测及新安装版 U 组。宿主机真实同名普通练习的隔离已通过。普通题错答不自动形成正式误区，不能证明两个非空误区相互隔离。

本地冻结引用 `feat/e53-a-alpha5` 仍为 `024cc32a0930ba17a16a171ed49828c4517a93b9`。重算原 EXE SHA-256 为 `a2d4d65ab06be587d09151209a352ba0ac58ad1f17033d41249742fa209ae637`。原 EXE 不含以上整改。未重打包、推送、切换产品身份、迁移或发布 Beta。
