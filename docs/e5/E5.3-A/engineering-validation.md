# E5.3-A-R2 工程验证记录

所有命令在仓库根目录执行（Windows 11 Home China；Node 24.14.0 / npm 11.9.0 / Electron 42.3.0 / electron-builder 26.8.1）。只记录真实结果，未执行的项明确标注。测试只使用本地依赖、mock 与合成 fixture，不调用真实模型 / API，不启动打包后的桌面应用，不访问真实学习目录。

## 1. 类型检查

| 命令 | 结果 |
| --- | --- |
| `npx tsc -p electron/tsconfig.json --pretty false`（`allowJs + checkJs`） | PASS（0 错误） |
| `npx tsc -p apps/learning-agent/tsconfig.json --noEmit --pretty false` | PASS（0 错误） |
| `npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit --pretty false` | PASS（0 错误） |

## 2. Electron 测试

```
npx vitest run electron
```

结果：**8 文件 / 116 例通过，0 跳过**（verbose 输出中无 `↓`）。

| 文件 | 本轮新增 / 更新 |
| --- | --- |
| `electron/readiness.test.ts` | `classifyBackendShutdown` 与后端 `SHUTDOWN_EXIT_CODES` 同步；只有 0 + 无信号 + 端口释放为 clean；70–75 各自映射为独立非 clean 结果；未知退出码 / 信号为 abnormal |
| `electron/sandbox.test.ts` | 真实写目录（data/learner、l2、l3、logs、sessions、config、skills、workspace 等）创建并 realpath 校验；config.json / ui-state.json 关键文件（目录冒充、目录 junction）拒绝；4 个 junction 相关用例**真实创建目录 junction 并断言拒绝，0 SKIP**（`ctx.skip(原因)` 仅在创建失败时触发，本轮未触发）；`applySandboxEnvironment` 主进程环境白名单 |
| `electron/main.test.ts` | 既有 IPC / 窗口 / 搜索链路经真实 bootstrap 与就绪门禁 |
| `electron/bootstrap.test.ts` | 新增：后端非 0 关闭码（70–75）均非 clean；父进程宽限超时后子进程再以 0 退出仍为 `force-killed`；身份 token 不被接受为关闭凭据；日志不含两种 token；意外退出关闭搜索窗口且未就绪时拒绝打开/恢复；重启时关闭旧搜索窗口并只在新端口、就绪后创建新窗口；旧代次搜索结果被丢弃；旧子进程无法确认停止时中止重启、不启动第二后端 |
| `electron/depcheck.test.ts` | 6 例负向夹具（沿用 R1 已验证结论，未改动） |
| `electron/desktop-runtime.test.ts` | 关闭偏好优先级（沿用） |
| `electron/open-with.test.ts`、`electron/window-resize.test.ts` | 既有 |

## 3. 后端受影响定向测试

| 命令 | 结果 |
| --- | --- |
| `npx vitest run apps/learning-agent/src/utils/process-fallback.test.ts` | 17 例通过：clean / timeout=70 / connections-force-closed=71 / close-failed=72 / drain-failed=73 / cleanup-failed=74 / duplicate-signal=75；drain 等待、drain 超时被总超时覆盖；关闭回调报错；空闲连接立即关闭与宽限后切断的区分 |
| `npx vitest run apps/learning-agent/src/storage/pending-writes.test.ts` | 4 例通过：合成 pending promise 超时与等待；真实 durable JSON / JSONL 写入后重读一致；CourseStore / LearningRecordStore / SessionMetaStore / L2 manifest 真实所有者写入后 drain 清空并重读一致 |
| `npx vitest run apps/learning-agent/src/server.desktop-shutdown.test.ts` | 6 例通过：健康响应仅含身份证明（不含关闭凭据）；缺失 / 空 / 错误 / 身份 token / 旧代次凭据均 404 且进程存活；合法凭据 202 → 退出码 0 → 端口释放；退出后重复请求无副作用；Host / Origin / Sec-Fetch 越界拒绝；新代次凭据有效而旧代次无效；CLI/Web 与无凭据部署 404；合成课程退出后从磁盘重读一致。每例仅 spawn 合成子进程（最小白名单环境、临时 home、随机空闲端口），不连接已有服务 |
| `npx vitest run apps/learning-agent/src/storage apps/learning-agent/src/courses/course-store.*.test.ts apps/learning-agent/src/learning/record-store.test.ts apps/learning-agent/src/shared/session-meta-store.test.ts` | 11 文件 / 223 通过 / 1 跳过（`file-store.test.ts` 的 POSIX 0o600 用例在 win32 跳过，环境预存） |

## 4. 全量回归（仅一次）

```
npx vitest run --maxWorkers=3 --minWorkers=1
```

结果：**281 文件通过；3499 例通过、3 例跳过、0 失败**（日志 `.tmp_repro/r2-full-suite.log`，未提交）。上一轮基线为 280 文件 / 3463 通过 / 3 跳过；本轮新增 1 个测试文件（`pending-writes.test.ts`）与 36 例。

3 个跳过均为环境预存、与本轮改动无关，已逐项核对：

| 用例 | 跳过原因 |
| --- | --- |
| `server/static-serve.test.ts` > rejects a br sibling symlink outside the static root | `file symlinks unavailable (EPERM)`（Windows 文件符号链接需要额外权限，静态 `skipIf`） |
| `server/static-serve.test.ts` > rejects a gzip sibling symlink outside the static root | 同上 |
| `storage/file-store.test.ts` > writes secret files with 0o600 and fixes pre-existing 0644 files | `skipIf(process.platform === "win32")`（POSIX 权限位在 Windows 不适用） |

本轮新增的 Electron junction 用例**没有新增 SKIP**：Windows 目录 junction 无需提权即可创建，4 个链接用例真实执行并断言通过。

## 5. 生产构建

```
npm run build
```

结果：PASS。产物核验：

- `apps/learning-agent/dist/server.js` 含 `x-inno-shutdown-token`、`INNO_SHUTDOWN_TOKEN`、`drainPendingAsyncWrites`；
- `apps/learning-agent/dist/utils/process-fallback.js` 含 `timeout: 70` 等关闭退出码；
- `apps/learning-agent/dist/storage/file-store.js` 含 `trackPendingAsyncWrite`；
- `electron/main.js` 使用 `classifyBackendShutdown`。

## 6. 打包与产物校验

```
npm run desktop:doctor
npm run desktop:dist:win
npm run desktop:verify:win
```

结果：全部通过。

- 构建来源提交 `9275261`；构建前已跟踪文件无差异，仅未跟踪 `.tmp_maas/`、`.tmp_repro/`（不打包）；
- 构建开始 2026-12-24T23:39:41Z，结束 2026-12-24T23:45:28Z；校验时间 2026-12-24T23:45:35.974Z；
- EXE 177,825,792 字节，SHA256 `40232daa5f8c7bd78fc68dded4acebde7e032ef2059dd7a73e96590a70ed8095`，`NotSigned`；
- 包内关键文件（`electron/main.js`、`sandbox.js`、`readiness.js`、`desktop-runtime.js`、`dist/server.js`、`dist/utils/process-fallback.js`、`dist/storage/file-store.js`、`web/dist/index.html`）与源码 / 构建产物 SHA256 逐项一致；
- 包内无 `apps/learning-agent/dist/**/*.test.*`、无 `desktop-test-doubles.ts`、无 `electron/tsconfig.json`；
- 上一候选 `462b766c` 存档于 `dist-electron/history/0.8.0-alpha.1-462b766c/`。

## 7. 依赖闭包（P6，沿用已验证结论，未改动）

```
node scripts/desktop-depcheck.mjs
```

结果：

```
dependency closure: OK — 23 highlight.js specifier(s) resolved from the packaged importer to nested highlight.js@10.7.3 (root highlight.js@10.7.3 present, not used); synthetic highlight 199 bytes
```

`electron/depcheck.test.ts` 6 例负向夹具通过。本轮未修改该检查、未升级依赖。

## 8. dry-run 沙箱校验

```
node scripts/desktop-smoke.mjs --exe "dist-electron/win-unpacked/My Learning Agent.exe" \
  --sandbox-root <合成根> --user-data <根内 userData> --documents <根内 Documents>
```

结果：exit 0；打印派生布局（含 learner / l2 / l3 / configFile / uiState）与子进程环境键白名单；合成根内无新文件；合成目录随后清理。仍**不是**实际启动验证。

## 9. 未执行

- 真实 NSIS 安装、独立启动、退出、卸载、重装 —— **NOT RUN**（安全边界阻断，见 installation-validation.md）。
- 真实模型调用 —— 0 次。
- 内容检查盲区见 [acceptance-report.md](./acceptance-report.md) §3。
