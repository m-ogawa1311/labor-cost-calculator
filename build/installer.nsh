!macro customInstall
  CreateShortCut "$SMPROGRAMS\仕掛・応援労務費計算.lnk" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
  CreateShortCut "$DESKTOP\仕掛・応援労務費計算.lnk" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
!macroend

!macro customUnInstall
  Delete "$SMPROGRAMS\仕掛・応援労務費計算.lnk"
  Delete "$DESKTOP\仕掛・応援労務費計算.lnk"
  Delete "$SMPROGRAMS\仕掛・応援労務費計算\仕掛労務費計算.lnk"
  Delete "$SMPROGRAMS\仕掛・応援労務費計算\応援労務費計算.lnk"
  Delete "$SMPROGRAMS\仕掛・応援労務費計算\日報就労時間抽出.lnk"
  RMDir "$SMPROGRAMS\仕掛・応援労務費計算"
  Delete "$DESKTOP\仕掛労務費計算.lnk"
  Delete "$DESKTOP\応援労務費計算.lnk"
  Delete "$DESKTOP\日報就労時間抽出.lnk"
!macroend
