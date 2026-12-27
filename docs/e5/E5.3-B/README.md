# E5.3-B · LearnSpace 产品更名与运行目录统一

产品名已确定为 **LearnSpace**，大小写固定，不另加中文名称。待 E5.3-A 验收通过后实施。保留已发布的 Alpha.5 标签、安装包及其校验值。

## 命名与路径目标

- 窗口、托盘、快捷方式、安装和卸载界面统一显示 LearnSpace。程序名为 `LearnSpace.exe`，安装包名为 `LearnSpace-Setup-${version}-x64.exe`。
- 新内部包名使用 `learnspace` 前缀，项目自有环境变量使用 `LEARNSPACE_` 前缀。同步检查桌面主进程、子进程、后端和构建脚本。保留第三方协议规定的名称。
- Windows 默认以 `%APPDATA%\LearnSpace` 为应用根目录，统一解析配置、数据和日志路径。默认工作区为系统文档目录下的 `LearnSpace`。文档目录不可用时回退到应用根目录下的 `workspace`，记住选择并尊重已有自定义路径。

## 升级与清理

1. 先验证现有安装标识 `com.mylearningagent.desktop` 的升级行为。改显示名时保留安装身份，避免出现两个卸载项。Electron 的 `userData` 可能随名称变化，首次读写前须明确新旧数据根。
2. 区分 Alpha.5 数据与更早的 Inno Agent 数据。升级时先验证来源和目标，遇到冲突停止并提示。迁移可重试，校验成功后再切换，保留原件。不凭目录名认领、覆盖或删除用户文件。
3. 清除运行时和日志模块默认写入 `.inno-agent` 的回退路径。排查 `.inner`、`inno-agent` 的实际创建者。仅保留经测试仍需要的迁移兼容逻辑，旧路径不得作为新安装的默认写入位置。
4. 保留 MIT 许可全文、Inno Agent Contributors 原作者署名、第三方声明与历史发布记录。

## 验收

仅在隔离 Windows 环境使用合成数据。分别验证全新安装、Alpha.5 覆盖升级、迁移中断重试、重启和卸载重装。核对课程、会话、学习证据、设置与工作区均可恢复，旧目录未被新建，未出现重复安装项。验证无文档目录时的回退行为。记录实际路径及测试结论，未执行项单列。

[迁移边界、实现位置与独立验收设计](upgrade-design.md) · [Alpha.5 空白验收回执模板](../E5.3-A/Alpha.5/windows-receipt.md)

[宿主机实测复核](../E5.3-A/Alpha.5/host-review.md) · [独立构建与可移植性预检](preflight.md)
