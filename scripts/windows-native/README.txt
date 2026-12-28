知屿 Windows x64 · 原生图像组件许可与源码

本目录的 NATIVE-SOURCES.zip 随应用离线提供。请将其解压到独立的短路径目录。
sources.json 列出 28 项版本、来源、SHA-256、构建配方与运行时文件摘要。
sources/ 保留原始源包和文件内版权，licenses/ 汇集部分声明和许可原文，
recipes/ 含原始配方和补丁。另见随附的 THIRD-PARTY-NOTICES.txt 与 LICENSE.txt。
组件许可各自适用。允许为个人使用修改和替换这些库，并为调试此类修改进行逆向工程。
请勿在运行时改写已加载的 DLL。不要将不受信任的 DLL 放入程序目录。

一、二进制对应关系

sharp 0.34.5 及 @img/sharp-win32-x64 0.34.5 使用 libvips 8.17.3。
https://github.com/lovell/sharp/tree/e0624568686516209c434de2d3c0ef6688f0811d
https://github.com/lovell/sharp-libvips/tree/20b5e899954907a3039d6e3d4c200aaa0ec52c4c
https://github.com/libvips/build-win64-mxe/tree/3c9ae8ebc1f0d72eba55b03af26c60177031d711

C 库对应 vips-dev-w64-web-8.17.3-static.zip 中的 libvips-42.dll。
上游 build/win.sh 排除 GNU C++ DLL。Windows C++ 绑定来自 sharp 的 src/binding.gyp
和 @img/sharp-libvips-dev 1.2.4。dev/package/ 含对应源文件与头文件，
win/package/ 含 @img/sharp-libvips-win32-x64 1.2.4 导入库和 GLib 配置。
libnsgif 由 libvips 源码内置，见 libvips/foreign/libnsgif 和 licenses/libnsgif。
libimagequant 使用 BSD 分支 4e82d9492db228a7a2057c442f7a6eb40508a0eb，
保留原构建配方指定的归档摘要。请勿以当前同名标签直接替换。
Cairo 保留源包 COPYING 所列的 LGPL 2.1 / MPL 1.1 选项及原文，
sharp 分发清单列出的 MPL 2.0 文本也随包提供。以各文件及适用许可为准。

二、重建与替换

在 Windows 的 Visual Studio 2022 x64 Native Tools 命令行进入解压目录。
需要 MSVC 和 Windows SDK。可修改 dev/package/cplusplus 下的实现并保持 ABI。
运行 rebuild.cmd，输出 out/libvips-cpp-8.17.3.dll。原始工程设置见 sharp 的
src/binding.gyp 和 .github/workflows/ci.yml。不同工具链可能产生不同摘要。

C 库在 Linux 容器中构建。保留符号链接解压 recipes 下的 build-win64-mxe
及 MXE 归档，参考 container/base.Dockerfile 和 build/overrides.mk，使用
./build.sh --without-prebuilt --target x86_64-w64-mingw32.static vips-web
应用原始配方及 patches。可将 sources/ 中相应源包按配方文件名提供给 MXE 的 pkg 缓存。
MXE 为配方指定的 llvm-mingw-20251022 分支留存快照。未锁定原始容器镜像，
重建可能需要联网获取工具链和其他依赖。不要使用 FFI 构建或改名替代 GNU 绑定。

验证时关闭应用，保留原始文件，在独立的可写测试副本中一次只替换一份兼容 DLL。
相对路径为 resources/app.asar.unpacked/node_modules/@img/sharp-win32-x64/lib。
恢复时使用原始副本，无需修改系统安全设置或系统搜索路径。
可用 Node.js x64 运行离线探针，三个参数依次为原始 lib 目录、新 DLL、开发用 node_modules。

node probe.cjs "<原始 lib 目录>" "out/libvips-cpp-8.17.3.dll" "<node_modules>"

探针使用 sharp 0.34.5、@img/sharp-win32-x64 0.34.5、semver 7.8.5、
detect-libc 2.1.2 与 @img/colour 1.1.0，比较替换前后小型合成图像的像素。
探针只在独立目录运行受信任的代码，未覆盖所有编解码器。
