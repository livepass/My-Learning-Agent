# LearnSpace 开发分支 · 许可与课程材料验收说明

基线为 51da1ed，保留已发布的 Alpha.5 和内部 Alpha.6。此页描述待验收的源码。没有生成新安装包，没有使用原用户资料，也没有真实模型验收。E5.3-A 仍为 PARTIAL。

## 依赖与许可来源

| 对象 | 采用的原文与范围 |
| --- | --- |
| proxy-agent-negotiate | 从 [1.1.1 npm 源包](https://registry.npmjs.org/proxy-agent-negotiate/-/proxy-agent-negotiate-1.1.1.tgz) 取 LICENSE。dist/index.js 与本地旧版的 SHA-256 均为 56f33d231c16933054a0dddc665abdc8514d952c84fa96b245e841875d05f5e5。只比较了该入口，不将新版署名倒推至 1.1.0。 |
| whatwg-url 和 tr46 | tesseract.js 的 node-fetch 2.7.0 会加载 whatwg-url，原 5.x 使用旧版 tr46 接口。限定该父依赖使用 [whatwg-url 16.0.1](https://registry.npmjs.org/whatwg-url/-/whatwg-url-16.0.1.tgz)，连同 [tr46 6.0.0](https://registry.npmjs.org/tr46/-/tr46-6.0.0.tgz) 和 webidl-conversions 8.0.1 一起调整。两份 MIT 原文来自锁定版的 LICENSE.txt 和 LICENSE.md。另附 [Unicode 许可](https://www.unicode.org/license.txt)。此更改超出上游 node-fetch 声明的版本范围，须验证实际加载。 |
| 其他运行时副本 | 从 ASAR 中的每份包清单读取名称、版本和位置，按锁定依赖读取原文、NOTICE、版权及附属许可证。缺失的已审计包按版本及 integrity 复用 [Alpha.6 固定证据](Alpha.6/licenses/audit.json)，含 esbuild、Go、x/sys、xxhash 等。 |
| 前端 | Vite 主构建和 Worker 分别采集 JS chunk 模块、资产来源及 CSS 模块，共用一份模块清单。pi-web-ui 采用 [v0.75.3](https://github.com/earendil-works/pi/blob/v0.75.3/LICENSE)。[Viz.js 固定提交](https://github.com/mdaines/viz-js/blob/99da545270e6e7b127a5c7ba65974b8a604a6358/packages/viz/backend/Dockerfile) 记录 Graphviz 16.0.0 和 Expat 2.8.4。保留三份原文和来源链接。PPTist 的单独 LICENSE 仍须存在。 |
| 字体 | [KaTeX 0.16.47](https://registry.npmjs.org/katex/-/katex-0.16.47.tgz) 的 dist/fonts 下各 TTF 的 name 表记录 13 提供版权和保留字体名称，按字体分组保留。附 SIL OFL 1.1 正文，取自 @docx-editor.dev/fonts 2.32.0 的 licenses/OFL-Carlito.txt 标准条文段，未套用 Carlito 署名。比对打入前端的独立字体文件字节，含 public/fonts/math 的定界符字体。docx 字体包被纳入时另收集各自 licenses 目录及 THIRD_PARTY_NOTICES。 |
| 文档字体 | @docx-editor.dev/fonts 和 fonts-cjk 均为 2.32.0。分别固定字体文件、THIRD_PARTY_NOTICES、OFL、Liberation、GUST、LPPL 和 Noto 授权材料的摘要。只在分发清单命中相应包时使用。独立字体按实际字节归属，未知字体或可识别的 CSS、HTML 内联字体须暂停审查。 |
| Windows 原生组件 | @img/sharp-win32-x64 0.34.5 的 LICENSE 仅有 Apache 2.0。另收录该包 README.md 的组件归属与 versions.json，附 [GPL 3.0](https://www.gnu.org/licenses/gpl-3.0.txt)、[LGPL 3.0](https://raw.githubusercontent.com/gcc-mirror/gcc/releases/gcc-14.2.0/COPYING3.LIB) 和 [MPL 2.0](https://www.mozilla.org/media/MPL/2.0/index.815ca599c9df.txt)。固定 libvips-42.dll、libvips-cpp-8.17.3.dll 和 sharp-win32-x64.node 三份二进制摘要。 |

### 兼容性与发行缺口

- [固定摘要及出处](../../../scripts/licenses/pins.json) 中的文档字体和 sharp 文件取自现有工作树的依赖目录，只提供静态对照。实际新 EXE 的内容、签名和许可完整性均未验收。原生库内部组件仍需逐一比对对应的版权、许可和源码交付方式，包括 libvips、图形与图像编解码组件。README 列表和几个通用许可文本不足以单独放行发行。
- 仅在 tesseract.js 7.0.0 的 node-fetch 2.7.0 下覆盖 whatwg-url。其 lib/index.js 会先 require 该模块，再使用 Node URL 或导出的 URL。16.0.1 的 CommonJS 入口包含 URL 导出。根级 node-fetch 3 不应用这一覆盖。锁文件中 whatwg-url、tr46、webidl-conversions 同时调整，不能直接只替换 tr46。引擎交集还受 @exodus/bytes 限制。实际解析与 CommonJS/ESM、Electron、SQLite、LiteParse 在目标运行时上的兼容性均未证实。建议在独立副本使用 Node 24 验证。当前 node_modules 尚未按新锁文件安装。
- [afterPack](../../../scripts/after-pack.cjs) 要求 Windows 使用 ASAR。生成 [统一许可正文和索引](../../../scripts/third-party-notices.cjs)，位置为 resources/THIRD-PARTY-NOTICES.txt 与 .json。项目原始 MIT 署名、Electron 与 Chromium 许可单独保留。未知声明、同版本来源冲突、未识别的字体和缺失的已固定文件应阻断打包。通用许可采用正文特征筛查，不等同于逐字核准。JS 内嵌资源、外部预编译文件的完整来源和所有嵌套依赖尚待复核。
- desktop:dist:win 串联 desktop:verify:win。后者重算许可索引并[读取 NSIS 内部 x64 7z 流](../../../scripts/installer-notices.cjs)，比较五份许可文件、app.asar 和被拆到 ASAR 外的上述原生文件。只支持当前未签名、单载荷布局。签名或布局改变时须独立更新校验方式。不会运行安装程序。检查器自身仍未执行。

## 课程资料的实际约束

1. 新导入只接收支持的文本、Markdown、PDF 和 DOCX。原始字节、提取后的 Markdown 和每份完整分片分别记录 SHA-256。SQLite 复用现有页摘要前 16 位，与命中路径及来源关联，再以全摘要核对磁盘分片。入库探针只说明至少一片可检索。对话附件不自动转为教材。无文字层的 PDF 须补充可提取文字，不增加 OCR。
2. 新来源的摘要页按来源 ID 分开，避免同名覆盖。重复上传只有在文件名、题名、类型、字节和经过校验的现有资料相符时才复用。历史资料保留可查看，缺版本指纹时要求从课程资料入口重新上传原文件。新上传未成功关联时须重新上传，已有来源重试须保持绑定有效。脱绑不会删除资料或历史题。资料归档、导入和 Wiki 修改共用进程内队列，遇到清单破损或重复 ID 拒绝异步改写。这个队列不提供跨进程事务。
3. [学习入口](../../../apps/learning-agent/src/server/routes/courses.ts) 的 POST /api/courses/:courseId/material-answer 接受 query、可选 session_id、mode。默认 lookup 是本机查找。lesson 为单次 AI 讲解，发送连续关键词和最多三段、每段至多 500 个字符的正文。服务端只接受当前课程活动绑定和经核实的词法命中，带会话时还检查归属。无可用材料时不给模型发请求。两种方式均不写入对话。通用 AI 对话另行选择。
4. [讲解解析器](../../../apps/learning-agent/src/courses/material-lesson.ts) 使用独立模型通道，不插入其他对话、档案、附件或工具。每条讲解必须有当次分配的引文 ID 和包含关键词、连续出现于该段的原文。标题、上传版本、段号、页码或章节来自服务端。结构无效、伪造引文、调用期间版本或绑定变化会拦截结果。摘录按不可信数据处理，结构化输入和引文核对无法证明每个推论正确，也不能完全排除提示注入。
5. 普通聊天及流式聊天要求 sessionId、course_id、knowledge_mode=model_knowledge。旧客户端缺字段将被拒绝，过期问卷不会自动启动新的付费请求。推荐教学走显式通用模式，严格材料 AI 讲解仍是独立的单轮入口。练习、复习和专项验证的模型知识回退默认关闭。未分类会话不得生成新题。计划默认使用课程材料，每个任务须引用已交给模型的材料单元。练习保存私有来源快照，界面标明来源类型。
6. 已提交题目与计划先按请求身份和意图检查回放，不重新生成。新请求在模型调用前和保存或返回前复核。计划在课程写入边界再次核对活动绑定与版本，练习在记录提交时复查选用来源。中途改变材料可能丢弃结果，已发出的调用仍可能计费。跨文件读写没有统一事务，外部程序同时改写文件或紧贴提交时刻切换绑定的情况须实测。
7. 连续关键词命中与目标覆盖偏保守，可能拒绝同义表达、单字、超出检索范围的材料。按文件流式读取有开销，尤其在计划多份原件和慢磁盘上。上传与当前单文件核对上限均为 100 MiB。后续应记录命中率与时延，不能通过无条件使用模型知识来提高成功率。

## 当前工作与 Beta 门槛

- 481f0ac 保存依赖、许可和打包流程，7e01ac8 保存课程校验与合成用例，d49f798 保存界面、模型授权与 LearnSpace 展示名。只做源码审阅。未安装、未构建、未运行测试、未调用服务或真实模型、未推送、未发布。
- 既有聊天与计划测试中只传旧字段、未绑定课程或伪造未封存页面的夹具须按新契约逐一核对。保留明确的旧客户端拒绝与历史可读用例，不能为了旧夹具放宽新请求。禁止把前序版本测试数算入本轮。
- E5.3-A 仍为 PARTIAL。保留 Alpha.5 已发布内容和 Alpha.6 内部候选，不覆盖旧输出。Alpha.5 的宿主机回执只适用于当时的包与用例。以独立可恢复的 Windows 环境补齐生命周期和失败恢复后再放行。
- 本次只改 LearnSpace 展示和非必需品牌署名。正式安装名、应用身份、用户目录及升级迁移仍以 [E5.3-B 设计](../E5.3-B/upgrade-design.md) 为准。先在合成副本验证路径冲突、链接拒绝、复制校验、切换、回滚及卸载重装。不得自动认领或删除旧用户目录。实际发行还需完成既定后续阶段与新候选的独立验收。

## 后续最小验收 · 全部 NOT RUN

使用可丢弃的工作副本、全新合成目录、假模型和调用计数，禁止连接已有服务或使用真实配置。分开记录以下各项，不复用旧包通过数。

1. 在隔离副本准备锁定依赖及本地 xlsx 包，核查 npm ci、锁文件差异、代理入口、Unicode 域名、node-fetch、LiteParse 加载。保留原有版本和安装包。执行 npm run build 及针对性回归。
2. 分别覆盖本机查找、严格 AI 讲解和通用对话，核对模式复位、过期问卷不重发、伪造引文和恶意指令。数学和 Python 都导入标题相同、正文互相矛盾的“变量”材料。仅搜本课程，检查外课 ID、仅命中标题或图关联、未绑定、空白扫描件、无索引、缺页、正文改变、原件、提取文本或分片任一摘要不符、索引旧版本、失效指纹和无命中。拒绝路径的模拟提供方调用数必须为零。
3. 合成模型返回期间脱绑、脱绑后重新绑定、改变文件、切课程或归档。确认不产生新题或草稿，历史请求重放零新增调用。验证显式授权、来源标签、模式重置、双主题、重启后检索、错误与重试、每项计划引用及超长材料截断。
4. 在独立输出目录生成内部候选。核对实际 Vite/ASAR 清单、未识别依赖、字体许可及二进制内附来源。分别删改副本中的正文、索引、字体、项目许可与归档，检查生成或验包失败。核查最终包摘要和来源提交。禁止使用旧危险脚本或直接覆盖 Alpha.6。
5. 独立 Windows 生命周期、真实模型质量、同名非空误区和故障恢复仍须另行授权及验收。未经放行不发布 Beta。
