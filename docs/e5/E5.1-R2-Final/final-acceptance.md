# E5.1-R2-Final 最终验收

验收日期：2026-12-01
分支：`fix/e51-r2-final-regression`
父提交：`22cdb736edddb1a28e01536c85da20b5497b4c7c`
最终 Commit / Tree：由最终汇报输出（文档无法自引用自身 SHA）

---

## 1. 最终结论

**PASS_WITH_KNOWN_LIMITATIONS**

- 六项收尾任务全部处理；
- 核心浏览器断言不再吞异常，负向检查能产生真实 FAIL 与非零退出；
- BR203/BR204/BR212/B23 有题目、证据、画像版本、课程归属与建议刷新的直接证据；
- BR211-A/B 分开验证；移动端 MF01–MF08 真实点击通过；
- 可信名称主题错配已复现并修复（唯一生产代码改动），FN01–FN08 全部通过；
- 全量 231 文件 / 2798 用例 / 2795 通过 / 0 失败 / 3 跳过；TypeScript 与构建通过。

剩余限制仅：真实模型 Provider 不可用、长期学习效果未验证、误区证据关联未实现、B16/B17/B21 未单独留浏览器证据、B23 第二类失败未覆盖、验证入口刷新采用安全降级。

---

## 2. C01–C16 收尾门禁

| 门禁 | 结论 | 依据 |
|---|---|---|
| C01 基准正确、R2 证据保留 | PASS | `22cdb73`；R2 assets 未覆盖 |
| C02 核心失败不再被吞 | PASS | 严格断言脚本 + 0 FAIL / EXIT 0 |
| C03 脚本负向验证真实失败 | PASS | `FAIL BR204`、`FAILURES 1`、`EXIT=1` |
| C04 BR203 题目/复习身份可追溯 | PASS | `q_f28c8adbd9164314`、`concept_review`、`free_recall`、`review:true` |
| C05 BR204 证据及课程归属 | PASS | `evt_28ac620a`、`course_452bc909`、`profile_version 2→3` |
| C06 BR212 证据与建议刷新 | PASS | S0/S1/S2、`evt_e75c8804`、mastery 0.4→0.4238、建议重读 |
| C07 B23 失败与恢复 | PASS | 500→无证据→200→`evt_cf...` 恰好 1 条 |
| C08 BR211-A/B 分别验证 | PASS | 成功刷新 / 失败刷新 |
| C09 移动端核心入口可操作 | PASS | MF01–MF08 @390/320 |
| C10 可信名称错配排除/修复 | PASS | FN02 复现 → conceptLabel 修复 → FN 8/8 |
| C11 普通练习/名称/幂等 | PASS | FN04/FN05/FN06 |
| C12 行动与复习门禁有效 | PASS | action-gate 7、review-gate 9、定向 367 |
| C13 测试/构建/差异记录准确 | PASS | 见 §3、§4 |
| C14 冻结边界 | PASS | 只改 `sessions.ts` / `question-service.ts` 的可信名称生成 |
| C15 报告/日志/脚本一致 | PASS | 以最终 `browser-summary.json` 等为准；R2 的 50→44、27→28 已更正 |
| C16 未执行与限制如实登记 | PASS | 见 §6 |

---

## 3. 测试与构建

### 3.1 本轮新执行

| 项目 | 结果 | 证据 |
|---|---|---|
| Final-05 真实 HTTP（FN01–FN08） | 修复前 1 失败（FN02）；修复后 8/8 | `assets/http/FN-before.txt` / `FN-after.txt` |
| 定向回归（16 文件） | 367 用例全通过 | `assets/targeted-tests/targeted-final.txt` |
| 全量 | **231 文件 / 2798 用例 / 2795 通过 / 0 失败 / 3 跳过** | `assets/full-suite/full-suite-final.txt`（`VITEST_EXIT=0`） |
| 前后端 TypeScript | 0 错误 | 本轮 `tsc --noEmit` |
| 完整构建 | `BUILD_EXIT=0` | `assets/build/build-final.txt` |
| 浏览器（严格断言） | 37 场景 / 0 FAIL / EXIT 0 | `assets/browser/browser-summary.json` |
| 脚本负向检查 | FAIL BR204 / EXIT 1 | `assets/script-negative-check/negative-BR204.txt` |

较 R2 基线新增 1 个测试文件、8 个用例（2790→2798）。

### 3.2 合法继承

- R1/R2 的历史全量与构建结论保留在各自 assets；
- 本轮未重复执行 R1/R2 的全部浏览器场景，只执行 Final 脚本（覆盖同一核心路径并加强断言）；
- B21 语言切换未执行，沿用既有 i18n 回归。

### 3.3 未执行

- 真实大模型教学（Provider 403）；
- B16/B17 浏览器场景；
- B23「已写入但客户端未收到」；
- 长期学习效果。

---

## 4. M01–M18 更新

| 门禁 | 结论 | 说明 |
|---|---|---|
| M01 基准/父版本 | PASS | `22cdb73` |
| M02 F-05 | PASS | R2 + 本轮回归 |
| M03 F-06 | PASS | R2 + BR206/207 应用内 |
| M04 F-07 | PASS | R2 + BR211-A/B |
| M05 F-08 题型/身份 | PASS | 题型门禁 + 可信名称生成 |
| M06/M07 复习/行动门禁 | PASS | 定向 367 |
| M08 普通练习/聊天 | PASS | FN05、B14/B15 |
| M09 证据/幂等 | PASS | FN06、R110/R314、BR204/BR212/B23 |
| M10 跨课程隔离 | PASS | BR201–BR204 |
| M11 BR201–BR212 | PASS | 37 场景 0 FAIL |
| M12 失败/取消/重试 | PASS | BR208/209/210/211-B、B22/B23 |
| M13 移动端 | PASS | MF01–MF08 |
| M14 TypeScript | PASS | 0 错误 |
| M15 构建 | PASS | `BUILD_EXIT=0` |
| M16 全量 | PASS | 231/2798/2795/0/3 |
| M17 冻结边界 | PASS | 见 §5 |
| M18 可追溯/可复现 | PASS | 报告 + 脚本 + evidence |

## 5. G01–G20 复核

R1 的 G01–G20 逐项复核仍为 PASS；与本轮直接相关的更新：

- **G04 服务端行动门禁**：新增可信名称生成，仍以 `concept_id`、课程、题型、推荐为门禁；FN07/FN08 通过；
- **G07 复习资格**：未改；
- **G09 普通练习/历史请求**：FN04/FN05/FN06 通过，指纹仍用原始 label；
- **G11 不伪造误区修复**：BR212 的 state_label 仍为 `misconception`，未自动解除；
- **G14 核心浏览器闭环**：37 场景 0 FAIL；
- **G18 全量无新增稳定失败**：0 失败；
- 其余 G01–G03、G05–G06、G08、G10、G12–G13、G15–G17、G19–G20 复核结论不变。

## 6. 已知限制

| 类别 | 内容 |
|---|---|
| 环境 | 真实模型 `bailian` 403，`REAL_MODEL_VALIDATION_NOT_EXECUTED` |
| 浏览器覆盖 | B16/B17/B21 未单独留浏览器证据；B23 第二类失败未覆盖 |
| 产品设计 | 正式证据不能携带 `misconception_id`；验证练习不自动解除误区 |
| 安全降级 | 刷新后不重建验证入口，要求从教学卡片重新开始 |
| 长期效果 | 未验证教学质量、误区修复率或学习效率 |
| 历史债务 | 推荐全局 Top-N；legacy 未归类知识点 |

## 7. 最终资格

**READY_FOR_FINAL_MERGE_REVIEW**（等待独立终审；未创建/合并 PR，未修改 main，未开始 E5.2）。
