!macro customInstall
  ; Compress only shipped files. The installation directory can contain unrelated files.
  ; XPRESS16K keeps update time short. Unsupported volumes can run the original files.
  SetOutPath "$INSTDIR"
  Push $0
  nsExec::Exec '"$SYSDIR\compact.exe" /C /I /Q /EXE:XPRESS16K "${APP_EXECUTABLE_FILENAME}" LICENSES.chromium.html icudtl.dat libGLESv2.dll resources.pak vk_swiftshader.dll d3dcompiler_47.dll ffmpeg.dll resources\app.asar resources\app.asar.unpacked\harness-worker-entry.mjs'
  Pop $0
  DetailPrint "Optional disk compression: $0"
  Pop $0
!macroend
