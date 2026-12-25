# E5.3-A-R2 / R2.1 工程验证记录

> R2.2（0.8.0-alpha.2）的验证记录见 [R2.2/regression-report.md](./R2.2/regression-report.md)：Electron 10 文件 / 158 例、全量 286 文件 / 3577 通过 / 3 预存跳过 / 0 失败、checkJs 与前后端 tsc 0 错误、构建与 verify 通过。本文件以下为 R2.1 历史记录。

所有命令在仓库根目录执行（Windows 11 Home China；Node 24.14.0 / npm 11.9.0 / Electron 42.3.0 / electron-builder 26.8.1）。只记录真实结果，未执行的项明确标注。测试只使用本地依赖、mock 与合成 fixture，不调用真实模型 / API，不启动打包后的桌面应用，不访问真实学习目录，不连接已有服务。

## 1. 类型检查

| 命令 | 结果 |
| --- | --- |
| `npx tsc -p electron/tsconfig.json --pretty false`（`allowJs + checkJs`） | PASS（0 错误） |
| `npx tsc -p apps/learning-agent/tsconfig.json --noEmit --pretty false` | PASS（0 错误） |
| `npx tsc -p apps/learning-agent/web/tsconfig.json --noEmit --pretty false` | PASS（0 错误） |

## 2. 原始复现（R2.1，纯内存 / 合成服务）

- P0-01：`node --input-type=module` 起一个只监听 `127.0.0.1:0` 的合成 `node:http` 服务器并记录请求头；用全局 `fetch` 请求 `/health`。记录到的请求头包含 `"sec-fetch-mode": "cors"`（另有 `accept`、`accept-language`、`user-agent: node`）；后端关闭路由对任何 `Sec-Fetch-*` 请求返回 404。Node 24.14.0 内置 Undici 7.21.0（`process.versions.undici`）。此前 R2 集成测试用原生 `node:http`、Electron 模拟用 `fetch` 桩，均未覆盖生产主进程的实际请求形状。
- P0-02：`node --import tsx` 调用真实 `file-store.ts` 的 `trackPendingAsyncWrite(Promise.reject(...))` 后再调用 `drainPendingAsyncWrites(1000)`：复现 `pendingAsyncWriteCount() === 0` 且返回 `{ok:true, remaining:0}`（失败写入被移除后排空误判成功）。

## 3. Electron 测试

```
npx vitest run electron
```

结果：**9 文件 / 127 例通过，0 跳过**。

| 文件 | 本轮更新 |
| --- | --- |
| `electron/shutdown-client.test.ts`（新增 10 例） | 合成 `node:http` 服务器：生产客户端被接受且不携带 `Origin`/`Sec-Fetch-*`/`Authorization`/`Proxy-Authorization`，凭据只在 `x-inno-shutdown-token` 头、不在 URL；对照演示全局 `fetch` 带 `sec-fetch-mode: cors` 被拒；非法参数与 stale target 不发请求；pid / 身份 token 不符、健康检查后目标变化均不发特权请求；错误凭据 404、302 不跟随、200、202 无确认、畸形健康响应、不可达端口、health/shutdown 超时均失败；两 token 不进日志与结果 |
| `electron/bootstrap.test.ts` | 主进程调用关闭客户端模块时携带私有凭据、pid、端口与 `isStillCurrent`（子进程退出后返回 false）；正常关闭不 `child.kill`；客户端失败/请求被拒为 `shutdown-not-accepted`（非 clean）并升级；身份/归属失败仍为 `ownership-unknown`；重复退出共享一次尝试 |
| `electron/readiness.test.ts` | `classifyBackendShutdown` 与后端退出码同步（沿用） |
| `electron/sandbox.test.ts` | 真实写目录、关键文件链接拒绝、4 个真实 junction 用例 0 SKIP、主进程环境白名单（沿用） |
| `electron/main.test.ts`、`depcheck.test.ts`、`desktop-runtime.test.ts`、`open-with.test.ts`、`window-resize.test.ts` | 沿用 |

## 4. 后端受影响定向测试

| 命令 | 结果 |
| --- | --- |
| `npx vitest run apps/learning-agent/src/utils/process-fallback.test.ts` | **18 例通过**（新增：`remaining:0, failures>0` 的排空结果判 `drain-failed`=73，非 clean） |
| `npx vitest run apps/learning-agent/src/storage/pending-writes.test.ts` | **11 例通过**：排空期间拒绝、多笔一失败、排空快照后新写失败、全完成成功、超时只结算一次且不回溯修改、已处理历史失败不污染后续排空、真实失败写入 + 恢复重试、JSON/JSONL durable 重读一致、四个真实所有者（CourseStore / LearningRecordStore / SessionMetaStore / L2 manifest）顺序写入重读一致、真实 CourseStore 写入未完成时触发排空并成功回读 |
| `npx vitest run apps/learning-agent/src/server.desktop-shutdown.test.ts` | **6 例通过**：合法关闭统一经生产关闭客户端模块（与 `main.js` 同一文件）对真实合成后端执行 → 202 接受 → 退出码 0 → 端口释放；错误凭据 / 错误身份 / stale target / 旧代次 / CLI / 无凭据均失败且进程存活；Host / Origin / Sec-Fetch 越界仍拒绝；健康响应不含关闭凭据；合成课程退出后从磁盘重读一致 |
| 存储层与所有者定向回归（R2 已完成） | 11 文件 / 223 通过 / 1 跳过（win32 预存跳过） |

## 5. 全量回归（仅一次）

```
npx vitest run --maxWorkers=3 --minWorkers=1
```

结果：**282 文件通过；3518 例通过、3 例跳过、0 失败**（日志 `.tmp_repro/r21-full-suite.log`，未提交）。R2 基线为 281 文件 / 3499 通过 / 3 跳过；本轮新增 `shutdown-client.test.ts`（10 例）、`pending-writes` +7 例、`process-fallback` +1 例、`bootstrap` +1 例。

3 个跳过与 R2 相同，均为环境预存、与本轮改动无关：

| 用例 | 跳过原因 |
| --- | --- |
| `server/static-serve.test.ts` > rejects a br sibling symlink outside the static root | `file symlinks unavailable (EPERM)` |
| `server/static-serve.test.ts` > rejects a gzip sibling symlink outside the static root | 同上 |
| `storage/file-store.test.ts` > writes secret files with 0o600 and fixes pre-existing 0644 files | `skipIf(process.platform === "win32")` |

## 6. 生产构建

```
npm run build
```

结果：PASS。产物核验：`apps/learning-agent/dist/storage/file-store.js` 含 `drainPendingAsyncWrites` 新语义与失败计数；`dist/utils/process-fallback.js` 含 `timeout: 70` 等关闭退出码；`electron/main.js` 引用 `./shutdown-client.js`。

## 7. 打包与产物校验（R2.1 候选）

```
npm run desktop:doctor
npm run desktop:dist:win
npm run desktop:verify:win
```

结果：全部通过。

- 构建来源提交 `c6aa956`（含 `8e40450` 源码）；构建前已跟踪文件无差异，仅未跟踪 `.tmp_maas/`、`.tmp_repro/`（不打包）；
- 构建开始 2026-12-25T00:24:27Z，结束 2026-12-25T00:30:22Z；安装包 mtime 2026-12-25T00:30:20.901Z；校验时间 2026-12-25T00:30:30.929Z；
- 版本 0.8.0-alpha.1，win32 x64；EXE **177,828,984** 字节，SHA256 **`3a86fb76cf80a4fc336dcf1ad3a19c7a9eaf8bfb05f81cd1e5c3b72a125abdf1`**，`NotSigned`；
- 包内关键文件与源码 / 构建产物 SHA256 一致：`electron/main.js` `de8a1a48…`、`electron/shutdown-client.js` `ab96ab81…`（`shutdown-client.d.ts` 未打包，运行时不需要）、`electron/sandbox.js` `1a9a0ffb…`、`electron/readiness.js` `3926a6ea…`、`electron/desktop-runtime.js` `1f853b25…`、`dist/server.js` `3e7a84e8…`、`dist/utils/process-fallback.js` `7d4db362…`、`dist/storage/file-store.js` `7ac83f60…`、`web/dist/index.html` `9dc3a4ca…`；
- 包内无 `apps/learning-agent/dist/**/*.test.*`、无 `desktop-test-doubles.ts`、无 `electron/tsconfig.json`；
- 上一候选 `40232daa` 存档于 `dist-electron/history/0.8.0-alpha.1-40232daa/`。

## 8. 依赖闭包（P6，沿用已验证结论，未改动）

```
node scripts/desktop-depcheck.mjs
```

结果：

```
dependency closure: OK — 23 highlight.js specifier(s) resolved from the packaged importer to nested highlight.js@10.7.3 (root highlight.js@10.7.3 present, not used); synthetic highlight 199 bytes
```

`electron/depcheck.test.ts` 6 例夹具通过。本轮未修改该检查、未升级依赖。

## 9. 未执行

- 真实 NSIS 安装、独立启动、退出、卸载、重装 —— **NOT RUN**（安全边界阻断，见 installation-validation.md）。
- 真实模型调用 —— 0 次。
- 内容检查盲区见 [acceptance-report.md](./acceptance-report.md) §3。
