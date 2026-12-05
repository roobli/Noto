; Noto's additions to electron-builder's assisted NSIS installer
; (`electron-builder.yml`, `nsis.include`).

; A Welcome page first, as most Windows installers open. electron-builder's
; assisted installer otherwise starts at the license.
!macro customWelcomePage
  !insertmacro MUI_PAGE_WELCOME
!macroend

!define NOTO_PROGID "Noto.Markdown"
!define NOTO_EXE "$INSTDIR\${APP_EXECUTABLE_FILENAME}"

!macro notoOpenWith EXT
  WriteRegNone SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${NOTO_PROGID}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".${EXT}" ""
!macroend

!macro notoForgetOpenWith EXT
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}\OpenWithProgids" "${NOTO_PROGID}"
!macroend

!macro customInstall
  ; Noto 0.1.x installed itself with Squirrel into %LOCALAPPDATA%\Noto, with
  ; no wizard and an uninstall entry of its own. Installing this version
  ; removes that copy, so Windows does not keep two Notos under Apps.
  ; Squirrel's uninstaller leaves its app folder behind, so the folder goes
  ; too; settings, history and plugins live in %APPDATA%\Noto and stay.
  ; Squirrel deletes shortcuts by name, and Noto.lnk on the desktop and in
  ; the Start menu are this installer's names too, so they are made again.
  ; Nothing happens when Noto is being installed into that folder.
  Push $R8
  Push $R9
  StrLen $R8 "$LOCALAPPDATA\Noto"
  StrCpy $R9 "$INSTDIR" $R8
  ${if} ${FileExists} "$LOCALAPPDATA\Noto\Update.exe"
  ${andIf} $R9 != "$LOCALAPPDATA\Noto"
    DetailPrint "Removing the earlier Noto in $LOCALAPPDATA\Noto"
    ExecWait '"$LOCALAPPDATA\Noto\Update.exe" --uninstall -s'
    RMDir /r "$LOCALAPPDATA\Noto"
    !insertmacro addStartMenuLink $keepShortcuts
    !insertmacro addDesktopLink $keepShortcuts
  ${endIf}
  Pop $R9
  Pop $R8

  ; "Open with" for Markdown, and nothing more. Noto is listed among the apps
  ; that open these files, and the one a double-click uses stays the reader's
  ; choice: the default value of .md is not touched, unlike electron-builder's
  ; own fileAssociations, which sets it.
  WriteRegStr SHELL_CONTEXT "Software\Classes\${NOTO_PROGID}" "" "Markdown document"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${NOTO_PROGID}\DefaultIcon" "" "${NOTO_EXE},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${NOTO_PROGID}\shell\open\command" "" '"${NOTO_EXE}" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "Noto"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"${NOTO_EXE}" "%1"'
  !insertmacro notoOpenWith md
  !insertmacro notoOpenWith markdown
  !insertmacro notoOpenWith mdown
  !insertmacro notoOpenWith mkd
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

; Taken away on every uninstall, an upgrade's included: the installer that
; runs it writes them again straight after.
!macro customUnInstall
  !insertmacro notoForgetOpenWith md
  !insertmacro notoForgetOpenWith markdown
  !insertmacro notoForgetOpenWith mdown
  !insertmacro notoForgetOpenWith mkd
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${NOTO_PROGID}"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
