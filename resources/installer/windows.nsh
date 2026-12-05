; Noto's additions to electron-builder's assisted NSIS installer
; (`electron-builder.yml`, `nsis.include`).

; A Welcome page first, as most Windows installers open. electron-builder's
; assisted installer otherwise starts at the license.
!macro customWelcomePage
  !insertmacro MUI_PAGE_WELCOME
!macroend

; Noto 0.1.x installed itself with Squirrel into %LOCALAPPDATA%\Noto, with no
; wizard and an uninstall entry of its own. Installing this version removes
; that copy, so Windows does not keep two Notos under Installed apps.
; Settings, history and plugins live in %APPDATA%\Noto and stay where they are.
;
; Squirrel's uninstaller deletes shortcuts by name, and Noto.lnk on the
; desktop and in the Start menu are this installer's names too, so they are
; made again afterwards. Nothing happens when that folder is the one being
; installed into.
!macro customInstall
  ${if} ${FileExists} "$LOCALAPPDATA\Noto\Update.exe"
  ${andIf} "$INSTDIR" != "$LOCALAPPDATA\Noto"
    DetailPrint "Removing the earlier Noto in $LOCALAPPDATA\Noto"
    ExecWait '"$LOCALAPPDATA\Noto\Update.exe" --uninstall -s'
    !insertmacro addStartMenuLink $keepShortcuts
    !insertmacro addDesktopLink $keepShortcuts
  ${endIf}
!macroend
