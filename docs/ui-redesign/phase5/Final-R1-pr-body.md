## E4.9i-Final-R1｜指定课程学习档案滚动修复

**缺陷：** `UI-PROFILE-SCROLL-01`
**基准：** `main@dc0044a8fda846cb90c475b6e4b14d34e1a0fcfb`（PR #25 合并提交）
**分支：** `fix/e49i-profile-course-scroll`
**验收报告：** `docs/ui-redesign/phase5/Final-R1-scroll-acceptance.md`
**证据：** `P2-7-assets/final-r1/`（before / after / regression / scroll-metrics.json / test-log.txt）

### 问题

我的学习档案 → 右上角选择「同义替换」后，页面无法向下滚动，教学偏好及页面底部不可访问。

真实 Chromium 1440×900 复现：

```text
课程面板 clientHeight 729 / scrollHeight 2386 / overflow-y visible
滚轮 0 -> 0（全部课程对照：0 -> 900）
最后一张卡片 top 2336 / bottom 2557，视口 900 → 不可达
```

### 根因

`shell.css` 的注释写"面板自己负责滚动"，但这条职责只被 `LearnerProfilePanel` 的
`overflow-y-auto` 类满足。`CourseLearnerPanel` 的根节点是 `.mla-stack-lg`，没有 `overflow`；
而 `.mla-main--flush` 是 `overflow: hidden`。于是指定课程视图没有任何滚动所有者，内容被裁掉。

排除项：`body/html` 无 `data-scroll-locked`；`min-height: 0` 在 `.mla-profile`、`.mla-profile-body`、
面板槽上均为 0；同一页面全部课程可滚；`pageErrors` 为空；无遮罩拦截。

### 修复（唯一生产改动）

```css
/* web/src/react/shell/shell.css */
.mla-profile .mla-profile-body > * {
	flex: 1;
	min-height: 0;
	height: auto;
	scrollbar-gutter: stable;
	overflow-y: auto;   /* 新增：把滚动职责声明在两个面板共用的槽上 */
}
```

- 不新增嵌套容器，不改 `ProfilePage` 结构；
- 不动 `.mla-shell` / `.mla-main--flush`，其他页面滚动策略不变；
- 全部课程面板本来就有 `overflow-y-auto`，属性作用在同一元素上，不产生第二个滚动条；
- 内容短的课程不产生滚动区域（SC07）。

### 修复前后（1440×900，课程 A）

| 指标 | 前 | 后 |
| --- | --- | --- |
| `overflow-y` | visible | auto |
| 滚轮后 `scrollTop` | 0 → 0 | 0 → 600 |
| 滚到底 `scrollTop` | 不可达 | 1657（= 2386 − 729） |
| 最后一张卡片 | top 2336，不可达 | 完整可见 |
| 可滚动祖先 | 0 | 1 |

### 滚动验收 SC01–SC24（24/24）

桌面用真实 `mouse.wheel`，移动端用 CDP 触摸手势（不是直接写 `scrollTop`）；
每个场景都断言 `scrollTopAfter > scrollTopBefore`，底部场景还要求
`scrollHeight − clientHeight − scrollTop ≤ 2` 且最后一张卡片在视口内。

- 功能：全部课程滚动、切课程后滚动、滚到底/回顶部、往返切换、连续 A/B、短课程无滚动区、长课程有滚动区、展开详情、失败恢复、选择器开关、延迟响应。
- 响应式：1920×1080 / 1440×900 / 1024×768（wheel），390×844 / 320×640（touch），深色、英文。
- 编辑安全：编辑期间滚动保留草稿、拒绝/确认切换、目标编辑、保存失败后滚动。

24 个场景 `pageErrors = []`，无横向溢出，每个可滚动视图恰好 1 个滚动容器。

### 移动端底部可达性补证（SC25/SC26）

原 SC16/17/19 只证明触摸能改变 `scrollTop`；新增两条独立补证，连续触摸直到真正到底：

| 编号 | 视口 | 触摸次数 | `scrollTop` | 最大滚动 | 底部卡片 |
| --- | --- | ---: | --- | --- | --- |
| SC25 | 390×844 | 6 | 0 → 2030 | 2030 | 教学偏好完整可见 |
| SC26 | 320×640 | 8 | 0 → 2306 | 2306 | 教学偏好完整可见 |

重复 CDP 触摸手势，未直接写 `scrollTop`；1 个滚动容器、无裁剪、无横向溢出、`pageErrors = []`。

### 累计证据（分两次运行，不是一次跑完）

| 组 | 数量 |
| --- | ---: |
| SC01–SC24 | 24 |
| SC25–SC26 | 2 |
| 历史回归（P2-7 18 + P2-6-R2 7 + P2-6-R1 19） | 44 |
| **累计独立场景** | **70** |

截图写入 `final-r1/regression/` 与 `evidence-supplement/`，P1–P2-7 原始证据未被覆盖。

### 测试与构建

| 验证 | 结果 |
| --- | --- |
| `tsc --noEmit`（web） | exit 0 |
| `npm run build` | exit 0（1m 19s） |
| 定向回归（23 文件） | 469/469 |
| 全量测试（干净运行） | 218 文件 / 2668 用例：**2667 通过 / 0 失败 / 1 跳过** |

与 P2-7 基准的 +2 通过 / −2 跳过有明确原因：`static-serve.test.ts` 两条
`it.skipIf(!fileSymlinks.supported)` 用例本次实际执行并通过，总数 2668 未变。

一次高负载下的全量运行出现 2 个与 CSS 无关的失败（`learning-http` 标题持久化、
`acceptance-regressions` 20s 超时），两个文件单独运行 33/33 通过；该次被排除并记录在
`test-log.txt` §7。失败项独立登记为 **K-04 | OBSERVED_NOT_REPRODUCED**：资源竞争是可能原因，
但未采集 CPU/内存实测数据，不确认根因，也不并入历史 K-03。

历史偶发 `server.e48-workbench.test.ts` 本轮未复现，不声称已修复（K-03）。

### 冻结范围

```text
apps/learning-agent/web/src/react/shell/shell.css   +13  -0
```

知识状态引擎、记忆、证据、数据库、服务端规则、复习资格、掌握度/置信度/稳定性、六类筛选、
DraftGuard、P2-6-R1 语义、P2-6-R2 快照、P2-7 跨视图语义、AppShell 全局布局：均无 diff。
K-01（320px 折叠态目标卡片）仍登记，不在本轮顺带修复。

### 结论

**PASS_WITH_KNOWN_LIMITATIONS**（K-01/K-02/K-03/K-04 与 L-01/L-02 保留）

证据补正记录：`Final-R1-evidence-correction.md`；原始全量/浏览器输出：
`final-r1/evidence-supplement/`。

未自动合并，未直接修改 main。E4.9i 正式封存待本 PR 人工合并后执行。
