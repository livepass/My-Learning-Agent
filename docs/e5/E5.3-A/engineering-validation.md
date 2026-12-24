# E5.3-A-R1 工程验证记录

所有命令在仓库根目录执行（Windows 11 Home China；Node 24.14.0 / npm 11.9.0 / Electron 42.3.0 / electron-builder 26.8.1）。只记录真实结果，未执行的项明确标注。测试只使用本地依赖、mock 与合成 fixture，不调用真实模型 / API，不启动打包后的桌面应用。

## 1. 差异格式

```
git diff --check
```

结果：通过（仅 CRLF 提示，无空白错误）。

## 2. 类型检查

| 命令 | 结果 |
| --- | --- |
| `npx tsc -p apps/learning-agent/tsconfig.json --noEmit --pretty false` | PASS（0 错误） |
| `npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit --pretty false` | PASS（0 错误） |
| `npx tsc -p electron/tsconfig.json --pretty false`（`allowJs + checkJs`） | PASS（0 错误） |

本轮 `checkJs` 暴露并修复 1 处类型问题：`main.js` 中 `app.setPath` / `app.getPath` 的路径名参数需要字面量联合类型（改为显式 `assertSandboxPath(name, expected)` 调用）。

## 3. Electron 测试

```
npx vitest run electron
```

结果：**8 文件 / 95 例全部通过**。

| 文件 | 覆盖 |
| --- | --- |
| `electron/readiness.test.ts` | 归属式就绪：未就绪 / token 不符 / pid 不符 / settings 与 courses 结构 / 503 重试 / 500 失败 / 畸形 JSON |
| `electron/sandbox.test.ts` | 批准根必需、Documents 必填、派生布局、普通文件、盘符根 / 盘符相对 / `..`、UNC / 设备、大小写、与真实目录重叠、junction 逃逸、布局复核、子进程环境白名单 |
| `electron/main.test.ts` | 既有 IPC / 窗口 / 搜索链路；改为通过真实 bootstrap 与就绪门禁打开主窗口（合成后端） |
| `electron/bootstrap.test.ts` | 正常启动；未就绪时托盘 / 第二实例 / activate 不开主窗口；端口冲突回退；探测中退出；延迟旧响应；重启换端口；pid 身份不匹配；探测抛错不重试 60 秒；退出结果分类（clean / abnormal / force-killed / kill-failed + 看门狗 / port-still-listening / ownership-unknown / 并发退出幂等） |
| `electron/depcheck.test.ts` | 合成夹具：根 / 嵌套版本不同、嵌套缺失、v11 子路径不支持、解析逃逸包外、importer 缺失 |
| `electron/desktop-runtime.test.ts` | 关闭偏好优先级（回退值不被 `ask` 遮蔽；设置页修改优先）；首启配置无 key / 无上游端点 |
| `electron/open-with.test.ts` | 既有 |
| `electron/window-resize.test.ts` | 既有 |

共享测试替身 `electron/desktop-test-doubles.ts` 只提供合成 Electron / child_process / net / fetch；userData 与 Documents 指向每个用例的临时目录，不创建真实进程或真实套接字。`sandbox.test.ts` 的 junction 用例在临时目录尝试创建目录 junction（Windows 下无需提权）；若环境拒绝创建则以受控分支跳过并注明，不自动提权。

## 4. 后端受影响测试

| 命令 | 结果 |
| --- | --- |
| `npx vitest run apps/learning-agent/src/utils/process-fallback.test.ts` | 10 例通过（含空闲连接立即关闭、宽限后切断残留连接、最小测试替身不额外排定时器） |
| `npx vitest run apps/learning-agent/src/server.desktop-shutdown.test.ts` | 2 例通过：带令牌 POST `/api/desktop/shutdown` → 202 且进程退出码 0、端口释放；无令牌 / 错误令牌 / 无 `INNO_RUNTIME_TOKEN` 部署 → 404 且进程不退出（真实子进程 + 临时 home，tsx 运行源码） |

## 5. 全量测试

```
npx vitest run --maxWorkers=3 --minWorkers=1
```

结果：**280 文件通过；3463 例通过、3 例跳过、0 失败**（日志 `.tmp_repro/r1b-full-suite.log`，未提交）。上一轮基线为 276 文件 / 3427 通过 / 3 跳过；本轮新增 4 个测试文件与 36 例（bootstrap、depcheck、desktop-runtime、server.desktop-shutdown 及扩充的 sandbox / process-fallback / main）。

## 6. 生产构建

```
npm run build
```

结果：PASS。产物核验：

- `apps/learning-agent/dist/server.js` 含 `pid: process.pid` 与 `/api/desktop/shutdown`；
- `apps/learning-agent/dist/utils/process-fallback.js` 含 `closeAllConnections` / `closeIdleConnections` 处理；
- `apps/learning-agent/web/dist/index.html` 存在。

## 7. 打包与产物校验

```
npm run desktop:doctor
npm run desktop:dist:win
npm run desktop:verify:win
```

结果：全部通过（详见 [desktop-build-guide.md](./desktop-build-guide.md) 与 [installation-validation.md](./installation-validation.md)）。

- 候选来自提交 `35241b3`；构建开始 2026-12-24T21:36:11Z，结束 2026-12-24T21:41:44Z；
- EXE 177,820,376 字节，SHA256 `462b766c0453756ca5bdbe8b6d64d19601438fb58ac51892cc5d1443262a039d`，`NotSigned`；
- 包内关键文件（`electron/main.js`、`sandbox.js`、`readiness.js`、`desktop-runtime.js`、`apps/learning-agent/dist/server.js`、`web/dist/index.html`）与源码 / 构建产物 SHA256 逐项一致；
- 打包已排除 `electron/desktop-test-doubles.ts`、`electron/tsconfig.json` 与 `apps/learning-agent/dist/**/*.test.*`（上一候选包内含 171 个编译后的后端测试文件，已在新候选中清零）。

## 8. 依赖闭包（P6，修正后）

```
node scripts/desktop-depcheck.mjs
```

结果：

```
dependency closure: OK — 23 highlight.js specifier(s) resolved from the packaged importer to nested highlight.js@10.7.3 (root highlight.js@10.7.3 present, not used); synthetic highlight 199 bytes
```

- 上一版检查用 `import.meta.resolve(spec, parent)`；实测 Node 24.14 忽略第二参（`parent` 未生效），从 eval 模块目录解析并命中根级 `highlight.js@11.12.0` 而报 `ERR_PACKAGE_PATH_NOT_EXPORTED`。上一版"通过"不能作为证据。
- 现方法：以 importer 目录为 cwd 运行 `node --input-type=module -e`，由 Node 真实 ESM 解析器从 `syntax-highlight.js` 位置向上查找；用 `realpath` + `path.relative` 判定边界；要求全部落在嵌套 `pi-coding-agent/node_modules/highlight.js` 内。
- 负向夹具（临时副本）验证了：根 11.12.0 / 嵌套 10.7.3 时解析到嵌套；嵌套缺失时失败；嵌套 v11 子路径不支持时失败；解析逃逸到父级 `node_modules` 时失败。
- 开发仓库根级为 `highlight.js@11.12.0`、嵌套为 10.7.3；打包后两者均为 10.7.3，检查证明实际解析目标是嵌套路径。未升级 `xlsx` / `rimraf`，未读取真实 Markdown。

## 9. dry-run 沙箱校验

```
node scripts/desktop-smoke.mjs --exe "dist-electron/win-unpacked/My Learning Agent.exe" \
  --sandbox-root <合成根> --user-data <根内 userData> --documents <根内 Documents>
```

结果：exit 0，打印派生布局与子进程环境键（白名单）；不创建进程、不创建目录（合成根内无新文件）；缺少 `--documents` 时 exit 1 拒绝。合成目录随后清空。这仍**不是**实际启动验证。

## 10. 未执行

- 真实 NSIS 安装、独立启动、退出、卸载、重装 —— 见 [installation-validation.md](./installation-validation.md)，全部 **NOT RUN**（受安全边界阻断）。
- 真实模型调用 —— 0 次（含模型列表与密钥探测）。
- 内容检查的盲区见 [acceptance-report.md](./acceptance-report.md) §3。
