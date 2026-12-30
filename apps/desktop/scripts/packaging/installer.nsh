; The installation directory can contain unrelated files. Use the same allowlist for
; compression and for correcting electron-builder's unpacked size in Installed apps.
!macro shippedFiles action
  !insertmacro ${action} "${APP_EXECUTABLE_FILENAME}"
  !insertmacro ${action} "LICENSES.chromium.html"
  !insertmacro ${action} "icudtl.dat"
  !insertmacro ${action} "libGLESv2.dll"
  !insertmacro ${action} "resources.pak"
  !insertmacro ${action} "vk_swiftshader.dll"
  !insertmacro ${action} "d3dcompiler_47.dll"
  !insertmacro ${action} "ffmpeg.dll"
  !insertmacro ${action} "resources\app.asar"
  !insertmacro ${action} "resources\app.asar.unpacked\agent-daemon.mjs"
  !insertmacro ${action} "resources\app.asar.unpacked\harness-worker-entry.mjs"
  !insertmacro ${action} "resources\app.asar.unpacked\workspace-cache-worker.mjs"
  !insertmacro ${action} "resources\app.asar.unpacked\node_modules\@agentclientprotocol\claude-agent-acp\dist\index.js"
  !insertmacro ${action} "resources\app.asar.unpacked\node_modules\@agentclientprotocol\codex-acp\dist\index.js"
  !insertmacro ${action} "resources\app.asar.unpacked\node_modules\skills\bin\cli.mjs"
!macroend

!macro appendCompactPath file
  !define /redef COMPACT_PATHS '${COMPACT_PATHS} "${file}"'
!macroend

!macro countSavings file
  ClearErrors
  FileOpen $1 "$INSTDIR\${file}" r
  ${IfNot} ${Errors}
    StrCpy $2 0
    FileSeek $1 0 END $2
    FileClose $1
    System::Call 'kernel32::GetCompressedFileSizeW(w "$INSTDIR\${file}", p 0) i.r3'
    ; Skip failed measurements and files outside the signed 32-bit range.
    ${If} $3 > 0
    ${AndIf} $2 > $3
      IntOp $2 $2 - $3
      IntOp $2 $2 / 1024
      IntOp $0 $0 + $2
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  ; XPRESS16K keeps update time short. Unsupported volumes can run the original files.
  SetOutPath "$INSTDIR"
  Push $0
  !define COMPACT_PATHS ""
  !insertmacro shippedFiles appendCompactPath
  nsExec::Exec '"$SYSDIR\compact.exe" /C /I /Q /EXE:XPRESS16K${COMPACT_PATHS}'
  !undef COMPACT_PATHS
  Pop $0
  DetailPrint "Optional disk compression: $0"
  !ifdef ESTIMATED_SIZE
    Push $1
    Push $2
    Push $3
    StrCpy $0 0
    !insertmacro shippedFiles countSavings
    ${If} $0 > 0
    ${AndIf} $0 < ${ESTIMATED_SIZE}
      IntOp $0 ${ESTIMATED_SIZE} - $0
      WriteRegDWORD SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "EstimatedSize" $0
    ${EndIf}
    ClearErrors
    Pop $3
    Pop $2
    Pop $1
  !endif
  Pop $0
!macroend
