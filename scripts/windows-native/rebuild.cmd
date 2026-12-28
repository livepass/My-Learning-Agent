@echo off
setlocal
rem Build a private test copy. Run in a Visual Studio 2022 x64 Native Tools prompt.
rem Direct invocation based on sharp src/binding.gyp. Output hashes can differ.
pushd "%~dp0" || exit /b 1
where cl.exe >nul 2>nul || (echo Missing MSVC compiler & exit /b 2)
if not "%VSCMD_ARG_TGT_ARCH%"=="x64" (echo Use the x64 developer prompt & exit /b 3)
set "DEV=%CD%\dev\package"
set "LIBV=%CD%\win\package\lib"
if exist out (echo Refusing to overwrite the existing output directory & exit /b 4)
mkdir out || exit /b 5
pushd out || exit /b 6
cl.exe /nologo /LD /MT /std:c++17 /EHsc /O1 /GL /DNDEBUG "/D_VIPS_PUBLIC=__declspec(dllexport)" /D_ALLOW_KEYWORD_MACROS /DG_DISABLE_ASSERT /DG_DISABLE_CAST_CHECKS /DG_DISABLE_CHECKS ^
 /I"%DEV%\include" /I"%DEV%\include\glib-2.0" /I"%LIBV%\glib-2.0\include" ^
 "%DEV%\cplusplus\VConnection.cpp" "%DEV%\cplusplus\VError.cpp" "%DEV%\cplusplus\VImage.cpp" "%DEV%\cplusplus\VInterpolate.cpp" "%DEV%\cplusplus\VRegion.cpp" ^
 /link /LTCG /OPT:REF /OPT:ICF /INCREMENTAL:NO /LIBPATH:"%LIBV%" libvips.lib /OUT:libvips-cpp-8.17.3.dll
set "RC=%ERRORLEVEL%"
popd
popd
exit /b %RC%
