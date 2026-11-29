# E4.9i-Final-R1 验收报告：指定课程学习档案滚动修复

| 项 | 值 |
| --- | --- |
| 缺陷编号 | `UI-PROFILE-SCROLL-01` |
| 任务 | E4.9i-Final-R1（滚动修复 + 阶段最终封存的前置修复） |
| 分支 | `fix/e49i-profile-course-scroll` |
| 开发基准 | `main@dc0044a8fda846cb90c475b6e4b14d34e1a0fcfb`（PR #25 合并提交） |
| 唯一生产改动 | `web/src/react/shell/shell.css`（+13 / −0，仅一条规则补 `overflow-y: auto` 与注释） |
| 结论 | **PASS_WITH_KNOWN_LIMITATIONS**（K-01 仍登记，见 §9） |

---

## 1. 用户问题与复现路径

用户在实际使用中发现：进入「我的学习档案」，用右上角课程选择器选择「同义替换」后，页面无法继续向下滚动，
教学偏好及页面底部内容不可访问。

复现路径：

```text
我的学习档案 → 全部课程 → 右上角课程选择器 → 同义替换 → 鼠标滚轮向下
```

在修复前的代码上用真实 Chromium（1440×900）执行该路径：

- 滚轮事件前后 `panel.scrollTop` 均为 `0`；
- 课程面板内容高 **2386px**，可视高 **729px**，`overflow-y: visible`；
- 最后一张卡片（教学偏好）位于 `top 2336 / bottom 2557`，视口高 900 —— 完全不可达；
- `document` 无横向溢出，`body/html` 无 `data-scroll-locked`，`pageErrors = []`。

修复前证据：`P2-7-assets/final-r1/before/`（4 张截图 + `scroll-metrics-before.json`）。

---

## 2. 根因

布局链（自外向内）：

| 容器 | overflow-y | 结果 |
| --- | --- | --- |
| `.mla-shell` | `hidden` | 固定视口，不滚动 |
| `.mla-main--flush` | `hidden` | 沉浸式页面的裁剪壳 |
| `.mla-profile` | `visible` | flex 列，无滚动职责 |
| `.mla-profile-body` | `visible` | 只约束高度（`flex:1; min-height:0`） |
| `.mla-profile-body > *`（面板槽） | **未声明** | 规则只给了 `flex:1; min-height:0; height:auto; scrollbar-gutter:stable` |
| `LearnerProfilePanel` 根 | `auto`（`overflow-y-auto` 类） | 全部课程能滚动 |
| `CourseLearnerPanel` 根（`.mla-stack-lg`） | `visible` | **没有滚动所有者** |

`shell.css` 的注释写着 "the panel inside owns its own scroll"，但这条职责只被
`LearnerProfilePanel` 的一个 utility 类满足；`CourseLearnerPanel` 从未拿到它。
切到指定课程后，唯一可能滚动的 `.mla-main--flush` 是 `overflow: hidden`，
于是内容被裁掉，滚轮没有可滚动祖先可作用——页面"锁死"。

### 2.1 排除的其他原因（逐项实测）

| 假设 | 证据 | 结论 |
| --- | --- | --- |
| Radix Select 关闭后残留滚动锁定 | `body` / `html` 均无 `data-scroll-locked`；SC11 打开再关闭选择器后滚轮仍有效 | 排除 |
| 鼠标滚轮被阻止 | 同一页面全部课程可滚；`pageErrors` 为空；无 `preventDefault` 迹象 | 排除 |
| `min-height: 0` 缺失 | `.mla-profile`、`.mla-profile-body`、面板槽计算值均为 `0px` | 排除 |
| Flex 高度计算错误 | 面板 `clientHeight 729` 正常，只是内容 2386 无法滚动 | 排除 |
| 透明遮罩拦截交互 | 选择器、编辑按钮、滚轮在全部课程下均正常；`elementFromPoint` 命中面板内容 | 排除 |
| 双滚动条 | 修复后 `.mla-profile-body` 祖先链上可滚动容器恰好 1 个 | 见 §5 |

---

## 3. 修复

在既有规则上补一条属性，不做结构改动：

```css
.mla-profile .mla-profile-body > * {
	flex: 1;
	min-height: 0;
	height: auto;
	scrollbar-gutter: stable;
	overflow-y: auto;   /* ← 新增 */
}
```

选择依据：

- **统一规则优于分支容器**：全部课程与指定课程共用同一个面板槽，把滚动职责声明在槽上，
  两个子面板都遵守同一条规则，不再依赖某个面板"碰巧"带了 utility 类。
- **不新增嵌套容器**：`ProfilePage` 不需要包一层 `overflow` div，DOM 不变。
- **不碰 AppShell**：`.mla-shell` 与 `.mla-main--flush` 的 `overflow: hidden` 原样保留，
  其他页面的滚动策略不受影响。
- `LearnerProfilePanel` 本来就有 `overflow-y-auto`，该属性作用在同一元素上，不产生第二个滚动条。

未采用的备选：仅在 `ProfilePage` 的指定课程分支加滚动容器——能达到同样效果，但会让两个视图
的滚动规则分叉，且多一层 DOM。

---

## 4. 修复前后容器测量对比（1440×900，课程 A）

| 指标 | 修复前 | 修复后 |
| --- | --- | --- |
| 面板 `clientHeight` | 729 | 729 |
| 面板 `scrollHeight` | 2386 | 2386 |
| 面板 `overflow-y` | `visible` | `auto` |
| 滚轮后 `scrollTop` | 0 → 0 | 0 → 600 |
| 滚到底 `scrollTop` | 不可达 | **1657**（= 2386 − 729，误差 0） |
| 最后一张卡片位置 | top 2336 / bottom 2557 | bottom ≤ 视口底（可见） |
| 可滚动祖先数量 | 0 | 1 |
| 横向溢出 | 无 | 无 |

320×640（课程 A）：

| 指标 | 修复前 | 修复后 |
| --- | --- | --- |
| `clientHeight` / `scrollHeight` | 353 / 2659 | 353 / 2659 |
| 触摸手势后 `scrollTop` | 0 | 369（SC17） |
| 最后一张卡片 | top 2615，不可达 | 可滚动到底部 |

---

## 5. 滚动断言（SC01–SC26）

脚本：`docs/ui-redesign/phase5/scripts/qa_profile_scroll.py`。
桌面用真实 `mouse.wheel`，移动端用 CDP `Input.dispatchTouchEvent` 触摸手势（非直接改 `scrollTop`）。
每条断言都要求 `scrollTopAfter > scrollTopBefore`，底部场景还要求
`scrollHeight − clientHeight − scrollTop ≤ 2` 且最后一张卡片完整落在视口内。

### 5.1 功能矩阵

| 编号 | 场景 | 结果 |
| --- | --- | --- |
| SC01 | 全部课程向下滚动 | 0 → 600 ✓ |
| SC02 | 切换至课程 A 后滚动 | 0 → 600 ✓ |
| SC03 | 课程 A 滚到底部 | 0 → 1657，底部可达 ✓ |
| SC04 | 从底部滚回顶部 | 1657 → 0 ✓ |
| SC05 | 切回全部课程 | 0 → 600 ✓ |
| SC06 | 连续切换 A/B 四轮 | 每轮 0 → 500，始终 1 个滚动容器 ✓ |
| SC07 | 内容较少的课程（1600×1400） | 无滚动区域（`scrollHeight ≤ clientHeight`），滚轮不移动 ✓ |
| SC08 | 内容较多的课程 | 内容溢出 1657px，1 个滚动容器 ✓ |
| SC09 | 展开 3 个知识点详情 | 0 → 2505，底部可达 ✓ |
| SC10 | 读取失败后恢复 | 恢复后 0 → 500 ✓ |
| SC11 | 选择器打开再关闭 | 无滚动锁定，0 → 500 ✓ |
| SC12 | 快速切换 + 延迟响应 | B 正常滚动 0 → 500，A 的迟到响应未覆盖 ✓ |

### 5.2 响应式矩阵

| 编号 | 视口 | 方式 | 结果 |
| --- | --- | --- | --- |
| SC13 | 1920×1080 | wheel | 0 → 600 ✓ |
| SC14 | 1440×900 | wheel | 0 → 600 ✓ |
| SC15 | 1024×768 | wheel | 0 → 600 ✓ |
| SC16 | 390×844 | touch | 0 → 491 ✓ |
| SC17 | 320×640 | touch | 0 → 369 ✓ |
| SC18 | 1440×900 深色 | wheel | 0 → 600 ✓ |
| SC19 | 390×844 英文 | touch | 0 → 491 ✓ |

### 5.3 编辑安全

| 编号 | 场景 | 结果 |
| --- | --- | --- |
| SC20 | 知识点编辑期间滚动 | 草稿保留，编辑器未卸载 ✓ |
| SC21 | 未保存草稿时拒绝切换 | 弹出确认，拒绝后范围与草稿保留，且页面仍可滚动 ✓ |
| SC22 | 确认放弃并切换 | 新课程正常滚动 0 → 500 ✓ |
| SC23 | 目标编辑期间滚动 | 目标草稿保留，取消不发 PATCH ✓ |
| SC24 | 保存失败后滚动 | 错误可见、草稿保留、页面可滚动 ✓ |

24/24 通过，`pageErrors` 全为空，无横向溢出。

### 5.4 滚动容器唯一性

每个场景的 `scrollers` 都记录祖先链上"确有溢出且 `overflow-y` 为 auto/scroll"的容器：

- 全部课程与指定课程均为 **1 个**（面板槽本身）；
- `.mla-main--flush` 与 `.mla-shell` 保持 `overflow: hidden`（脚本逐场景断言）；
- SC07 的短内容课程为 **0 个**，即没有无意义的滚动区域。

### 5.5 移动端到底补证（SC25–SC26）

SC16/SC17/SC19 只证明"触摸手势能改变 `scrollTop`"；补证场景要求**连续触摸直到真正的底部**。

| 编号 | 视口 | 触摸次数 | `clientHeight` / `scrollHeight` | `scrollTop` | 最大滚动 | 底部卡片 |
| --- | --- | ---: | --- | --- | --- | --- |
| SC25 | 390×844 | 6 | 557 / 2587 | 0 → **2030** | 2030 | 教学偏好，完整在滚动容器内，无祖先裁剪 |
| SC26 | 320×640 | 8 | 353 / 2659 | 0 → **2306** | 2306 | 教学偏好，完整在滚动容器内，无祖先裁剪 |

两者都满足 `scrollHeight − clientHeight − scrollTop = 0`，可滚动容器 1 个，无横向溢出，
`pageErrors = []`。方法是重复 CDP `Input.dispatchTouchEvent` 滑动，**没有直接写 `scrollTop`**。
证据：`final-r1/evidence-supplement/`（指标 + 两张截图）。

---

## 6. 历史回归（44 个场景）

| 组 | 数量 | 结果 |
| --- | --- | --- |
| P2-7（B01–B18） | 18 | 全部通过 |
| P2-6-R2（R2-B01–B07） | 7 | 全部通过 |
| P2-6-R1 / P2-6（R01–R08 + B01–B10 复跑） | 19 | 全部通过 |
| 合计 | **44** | **44/44** |

截图写入 `P2-7-assets/final-r1/regression/`（54 张），P1–P2-7 的原始证据目录未被写入。

### 6.1 累计证据（分开执行，不是一次运行）

| 组 | 数量 | 执行方式 |
| --- | ---: | --- |
| Final-R1 滚动场景 SC01–SC24 | 24 | 一次脚本运行 |
| 移动端到底补证 SC25–SC26 | 2 | 单独补证运行 |
| 历史回归（P2-7 / P2-6-R2 / P2-6-R1） | 44 | 与 24 场景同一次运行 |
| **累计独立场景** | **70** | 24 + 2 + 44，分两次运行 |

这 70 个场景**不是**在同一次运行中执行的，报告不据此声称"一次性跑完 70 个"。

---

## 7. 测试与构建

| 步骤 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript（web） | `npx tsc --noEmit -p apps/learning-agent/web/tsconfig.json` | exit 0 |
| 完整构建 | `npm run build` | exit 0（后端 tsc + 前端 tsc + vite，1m 19s） |
| 定向回归 | 与 P2-7 相同的 23 个文件 | **469/469** |
| 全量测试（干净运行） | `npx vitest run` | **218 文件 / 2668 用例：2667 通过 / 0 失败 / 1 跳过** |

### 7.1 与历史基准对比

| 指标 | P2-7 | Final-R1 |
| --- | --- | --- |
| 测试文件 | 218 | 218 |
| 总用例 | 2668 | 2668 |
| 通过 | 2665 | 2667 |
| 失败 | 0 | 0 |
| 跳过 | 3 | 1 |
| 定向回归 | 469/469 | 469/469 |
| 浏览器 | 44/44 | 24 + 2 补证 + 44 回归（累计 70） |

**+2 通过 / −2 跳过的原因（已核实，不是删改测试）**：`server/static-serve.test.ts` 有两个用例
以 `it.skipIf(!fileSymlinks.supported)` 为门；本次运行符号链接探测返回支持，两条用例实际执行并通过，
不再计入跳过；`storage/file-store.test.ts` 的 win32 专用用例仍然跳过。总数 2668 未变，
没有新增、删除或放宽任何测试。

### 7.2 一次被排除的全量运行

第一次全量运行（在系统负载很高时，用时 742.85s，对比 P2-7 的 379.97s）出现 2 项失败：

- `server.learning-http.test.ts > persists the first auto-generated title for a brand-new session`
- `memory/learner/acceptance-regressions.test.ts > does not trust an index whose entries were emptied`
  （20s 超时）

两者都在本轮未触碰的文件里；单独运行这两个文件为 **33/33 通过**。
该次运行用时 742.85s（P2-7 同套件 379.97s），形态与资源等待一致，但**没有采集 CPU/内存实测数据**，
因此只记录"资源竞争是**可能**原因，不是已确认的根因"。不作为结论，也不写成"已修复"。
两项独立登记为 **K-04 | OBSERVED_NOT_REPRODUCED**（`final-r1/known-issues-supplement.md`），
不并入 K-03。第二次干净运行的 2667/2668 才是本报告采用的数字。

### 7.3 浏览器清理警告

`qa_profile_scroll.py` 结束时打印了 2 条 asyncio "Task was destroyed but it is pending" 警告，
来自已关闭页面上的 route handler。它发生在所有场景结束、指标写入之后，不影响任何结果；
原文已记录在 `test-log.txt` §9，未隐藏、也未据此宣称"零警告"。

历史偶发失败 `server.e48-workbench.test.ts` 在本轮两次全量运行中均未出现；
不声称其根因已解决（K-03）。

---


---

## 8. 冻结范围核查

`git diff --numstat`（相对 `main@dc0044a`）：

```text
apps/learning-agent/web/src/react/shell/shell.css   +13  -0
```

| 冻结项 | 结论 |
| --- | --- |
| 知识状态引擎 / 学习记忆 / 证据生成与重放 | 无 diff |
| 数据库与数据结构 / 服务端 API 规则 | 无 diff |
| 正式复习资格 / 掌握度、置信度、稳定性 | 无 diff |
| 六类筛选规则 / `KnowledgeDraftGuard` | 无 diff |
| P2-6-R1 可信度语义 / P2-6-R2 编辑快照 / P2-7 跨视图语义 | 无 diff |
| 全局 AppShell 布局 / 其他页面滚动策略 | 无 diff（`.mla-shell`、`.mla-main` 未改） |
| K-01 320px 折叠态目标卡片 | 未修，仍登记为独立缺陷 |

---

## 9. 剩余限制

| 编号 | 限制 | 状态 |
| --- | --- | --- |
| K-01 | 320px 折叠态目标卡片内容列 18px | 既有，独立任务，本轮不顺带修 |
| K-02 | 客户端与服务端复习资格逻辑重复 | 独立架构优化 |
| K-03 | `server.e48-workbench.test.ts` 历史偶发失败 | 持续观察，不声称已修复 |
| K-04 | Final-R1 首次全量运行的两项失败（`learning-http` 断言、`acceptance-regressions` 超时） | **OBSERVED_NOT_REPRODUCED**，独立登记，未改代码 |
| L-01 | 浏览器采用模拟 API | 证据边界说明；服务端规则由 Vitest 证明 |
| L-02 | 课程范围由前端 Store 管理 | 既有架构约束 |

另外：`qa_profile_scroll.py` 退出时仍会打印 asyncio "Task was destroyed but it is pending"
清理警告（来自已关闭页面上的 route handler）。它发生在解释器退出阶段：`main()` 已返回、
24 + 44 个场景已结束、指标文件已写入。重定向文件里这两条警告出现在 OK 行**之前**，是
stdout 有缓冲、stderr 无缓冲造成的顺序假象，不代表警告先于场景完成。原始两段文本已逐字记入
`test-log.txt` §9，不隐藏，也不声称警告已修复。

---

## 10. 实际 HEAD

| 项 | 值 |
| --- | --- |
| 分支 | `fix/e49i-profile-course-scroll` |
| 开发基准 | `main@dc0044a8fda846cb90c475b6e4b14d34e1a0fcfb` |
| 补正前 HEAD | `19ac08b5a42f9b5c80fefd685bbe82d237c76de5`（独立终审核查的提交） |
| 补正提交 | 见 `git log -1`（本文件随该提交一起推送，无法写入自身哈希） |
| 生产代码差异 | `git diff 19ac08b...HEAD -- apps/` **为空**（本轮只改文档与证据） |
| PR | 待创建（本环境 `gh` 未登录，见 §11） |

---

## 11. PR 状态（如实说明）

本环境的 GitHub CLI 未登录（`gh auth status` 返回未登录，且无 `GH_TOKEN`），`gh pr create` 直接要求先登录，
因此**未能通过命令行创建 PR**。分支已推送，PR 描述已写入 `Final-R1-pr-body.md`，可用以下页面创建：

```text
https://github.com/livepass/My-Learning-Agent/compare/main...fix/e49i-profile-course-scroll
```

未开启自动合并，未直接修改 main。E4.9i 正式封存（T09）仍未执行，待本 PR 人工合并后按任务书执行。
