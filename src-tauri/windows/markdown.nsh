!include "${__FILEDIR__}\icon.nsh"

; Register an Open With candidate for the current user. Windows owns the
; default handler. Never write .md's default value or Explorer's UserChoice.
!define CERUDEW_MD_PROGID "Cerudew.Markdown.1"
!define CERUDEW_MD_CLASS "Software\Classes\${CERUDEW_MD_PROGID}"
!define CERUDEW_MD_CHOICES "Software\Classes\.md\OpenWithProgids"

Var CerudewOwnedModel

!macro NSIS_HOOK_POSTINSTALL
  ClearErrors
  WriteRegStr HKCU "${CERUDEW_MD_CLASS}" "" "Cerudew Markdown Document"
  WriteRegStr HKCU "${CERUDEW_MD_CLASS}\DefaultIcon" "" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr HKCU "${CERUDEW_MD_CLASS}\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  IfErrors cerudew_md_install_done
  WriteRegStr HKCU "${CERUDEW_MD_CHOICES}" "${CERUDEW_MD_PROGID}" ""
  ; SHCNE_ASSOCCHANGED, SHCNF_IDLIST, NULL, NULL.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
cerudew_md_install_done:
  ; The optional model is never requested by unattended installations.
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
  ${AndIf} $UpdateMode <> 1
    Push $0
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --setup-image-model' $0
    Pop $0
  ${EndIf}
  ClearErrors
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Verify against the local, per-user installation receipt while the
  ; executable still exists. Removal waits until uninstall actually succeeds.
  StrCpy $CerudewOwnedModel 1
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --check-owned-image-model' $CerudewOwnedModel
    IfErrors 0 +2
    StrCpy $CerudewOwnedModel 1
    ClearErrors
  ${EndIf}
!macroend

; Keep the association if the running-app prompt cancels removal.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $CerudewOwnedModel = 0
    Delete "$INSTDIR\image-models\birefnet-managed.onnx"
    Delete "$INSTDIR\image-models\birefnet-managed.receipt"
    RMDir "$INSTDIR\image-models"
    RMDir "$INSTDIR"
  ${EndIf}
  ; An older uninstaller must leave a newer installation's registration intact.
  Push $0
  ReadRegStr $0 HKCU "${CERUDEW_MD_CLASS}\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"' 0 cerudew_md_uninstall_done
  DeleteRegValue HKCU "${CERUDEW_MD_CHOICES}" "${CERUDEW_MD_PROGID}"
  DeleteRegKey HKCU "${CERUDEW_MD_CLASS}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
cerudew_md_uninstall_done:
  Pop $0
  ClearErrors
!macroend
