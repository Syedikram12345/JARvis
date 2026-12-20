!include "nsDialogs.nsh"

Var JARVISPreferredNameField

!macro customPageAfterChangeDir
  Page custom JARVISNamePageCreate JARVISNamePageLeave
!macroend

Function JARVISNamePageCreate
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 18u "What should JARVIS call you?"
  Pop $0
  ${NSD_CreateLabel} 0 22u 100% 18u "Choose a name with 1-40 characters."
  Pop $0
  ${NSD_CreateText} 0 46u 100% 14u "Boss"
  Pop $JARVISPreferredNameField
  nsDialogs::Show
FunctionEnd

Function JARVISNamePageLeave
  ${NSD_GetText} $JARVISPreferredNameField $0
  StrLen $1 $0
  IntCmp $1 1 jarvisNameLengthValid jarvisNameTooShort jarvisNameLengthValid
  jarvisNameLengthValid:
  IntCmp $1 40 jarvisNameCheckChars jarvisNameCheckChars jarvisNameTooLong
  jarvisNameCheckChars:
  StrCpy $1 0
  jarvisNameCheckCharLoop:
  StrCpy $2 $0 1 $1
  StrCmp $2 "" jarvisNameValid
  CharToASCII $3 $2
  IntCmp $3 31 jarvisNameInvalid jarvisNameInvalid jarvisNameCheckDelete
  jarvisNameCheckDelete:
  StrCmp $3 127 jarvisNameInvalid
  IntOp $1 $1 + 1
  Goto jarvisNameCheckCharLoop
  jarvisNameTooShort:
  MessageBox MB_ICONEXCLAMATION|MB_OK "Please enter a name."
  Abort
  jarvisNameTooLong:
  MessageBox MB_ICONEXCLAMATION|MB_OK "Please use a name of at most 40 characters."
  Abort
  jarvisNameInvalid:
  MessageBox MB_ICONEXCLAMATION|MB_OK "The name cannot contain control characters."
  Abort
  jarvisNameValid:
  WriteRegStr HKCU "Software\JARVIS" "PreferredName" "$0"
FunctionEnd
