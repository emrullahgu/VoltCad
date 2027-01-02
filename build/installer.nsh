; VoltCad kurulumuna ekler (electron-builder build/installer.nsh dosyasını kendiliğinden alır). Ayrıntı: docs/features/masaustu.md
; electron-builder her uzantının varsayılan programını koşulsuz VoltCad yapar ve kaldırırken bu değeri silmez. Burada:
;   - kurulum: uzantının çalışan bir sahibi varsa (AutoCAD'in .dwg'si, Windows'un .scr ekran koruyucusu) sahibi korunur;
;     VoltCad yalnız "Birlikte aç" listesine girer. Önceki VoltCad kurulumunun varsayılanı olduğu gibi kalır.
;   - kaldırma: varsayılan hâlâ VoltCad'i gösteriyorsa silinir (silinmiş türe işaret eden kayıt dosyayı açılamaz yapardı).
; Tür adları package.json build.fileAssociations ile aynı olmalı (tests/r5-masaustu.test.js denetler).

!macro vcEachExt DO
  !insertmacro ${DO} "dwg" "AutoCAD Drawing"
  !insertmacro ${DO} "dxf" "Drawing Exchange Format"
  !insertmacro ${DO} "lsp" "AutoLISP"
  !insertmacro ${DO} "scr" "AutoCAD Script"
!macroend

; Kurulumdan önceki sahip. Türü kayıtlı değilse (kaldırılmış program) sahip yok sayılır
!macro vcReadOwner VAR ROOT EXT
  ReadRegStr ${VAR} ${ROOT} "Software\Classes\.${EXT}" ""
  ${if} ${VAR} != ""
    EnumRegKey $R9 HKCR "${VAR}\shell" 0
    ${if} $R9 == ""
      StrCpy ${VAR} ""
    ${endIf}
  ${endIf}
!macroend
!macro vcRemember EXT CLASS
  Var /GLOBAL vcUser_${EXT}
  Var /GLOBAL vcMachine_${EXT}
  !insertmacro vcReadOwner $vcUser_${EXT} HKCU "${EXT}"
  !insertmacro vcReadOwner $vcMachine_${EXT} HKLM "${EXT}"
!macroend
!macro vcRestore EXT CLASS
  ${if} $installMode == "all"
    ${if} $vcMachine_${EXT} != ""
      WriteRegStr HKLM "Software\Classes\.${EXT}" "" "$vcMachine_${EXT}"
    ${endIf}
  ${elseIf} $vcUser_${EXT} != ""
    WriteRegStr HKCU "Software\Classes\.${EXT}" "" "$vcUser_${EXT}"
  ${elseIf} $vcMachine_${EXT} != ""
  ${andIf} $vcMachine_${EXT} != "${CLASS}"
    DeleteRegValue HKCU "Software\Classes\.${EXT}" ""
  ${endIf}
!macroend
!macro vcForget EXT CLASS
  ReadRegStr $R9 SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  ${if} $R9 == "${CLASS}"
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  ${endIf}
!macroend

!macro customInit
  !insertmacro vcEachExt vcRemember
!macroend
; Program dosyasının adı 2026 sürümüne kadar yılla değişirdi, artık "VoltCad.exe" (package.json win.executableName). Gezgin'de
; "Birlikte aç" ile elle seçilmiş eski program dosyası bu klasördeyse kaydı yeni dosyaya çevrilir; yoksa varsayılan ölü kalırdı.
; Başka klasördeki (taşınabilir) kopyanın kaydına dokunulmaz.
!macro vcMoveOpenWith OLDEXE
  ReadRegStr $R9 HKCU "Software\Classes\Applications\${OLDEXE}\shell\open\command" ""
  ${if} $R9 == `"$INSTDIR\${OLDEXE}" "%1"`
    WriteRegStr HKCU "Software\Classes\Applications\${OLDEXE}\shell\open\command" "" `"$appExe" "%1"`
  ${endIf}
!macroend

; Güncelleme ve kaldırma kurulum klasörünün TAMAMINI siler (electron-builder uninstaller.nsh: RMDir /r $INSTDIR). electron-builder
; yolda "VoltCad" geçiyorsa alt klasör açmaz: projelerin durduğu "D:\VoltCad" seçilirse program oraya kurulur, projeler de
; silinirdi. Önceki kurulumun klasörü aynen kalır; yoksa yalnız adı "VoltCad" olan boş ya da yeni klasöre doğrudan kurulur.
!macro customPageAfterChangeDir
  Function vcInstFilesPre
    ReadRegStr $R9 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $R9 != $INSTDIR
      ${DirState} "$INSTDIR" $R8
      ${GetFileName} "$INSTDIR" $R7
      ${if} $R8 == 1
      ${orIf} $R7 != "${APP_FILENAME}"
        StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
      ${endIf}
    ${endIf}
    Call instFilesPre
  FunctionEnd
  !undef MUI_PAGE_CUSTOMFUNCTION_PRE
  !define MUI_PAGE_CUSTOMFUNCTION_PRE vcInstFilesPre
!macroend

!macro customInstall
  !insertmacro vcEachExt vcRestore
  !insertmacro vcMoveOpenWith "VoltCad 2026.exe"
  !insertmacro vcMoveOpenWith "VoltCAD Viewer.exe"
  !insertmacro UPDATEFILEASSOC
!macroend
!macro customUnInstall
  !insertmacro vcEachExt vcForget
  !insertmacro vcForget "vcad" "VoltCAD Projesi"
  !insertmacro UPDATEFILEASSOC
!macroend
