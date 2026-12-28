; electron-builder falls back to the package name for non-ASCII product names.
; Preserve Beta.1's default install folder even on a clean install. An existing
; install location from the GUID-specific registry key still takes priority.
!define /redef APP_FILENAME "LearnSpace"
