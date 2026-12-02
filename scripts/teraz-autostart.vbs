' Teraz - autostart lokalnego serwera aplikacji po zalogowaniu (Windows), bez okna konsoli.
' Skrot do tego pliku w folderze Autostart (shell:startup). Uruchamia serve-local.mjs (Node, tylko 127.0.0.1 i ::1).
'
' Codzienny Teraz (port 8173) jest serwowany ze STABILNEJ kopii: drzewo robocze Gita %USERPROFILE%\Teraz-codzienny
' na ostatniej WYPCHNIETEJ wersji (origin/main) - nie z katalogu, w ktorym trwa praca (zmiany w trakcie pracy,
' takze celowo zepsute w testach mutacyjnych, nie trafiaja do codziennej aplikacji).
' Przy kazdym logowaniu: git fetch origin main (bez okienek logowania - GCM_INTERACTIVE=never, GIT_TERMINAL_PROMPT=0),
' potem przejscie kopii na origin/main. Blad ktoregokolwiek kroku = wpis w %LOCALAPPDATA%\Teraz\serwer.log
' i serwer z dotychczasowej (ostatnio poprawnie pobranej) wersji. Recznie:
'   git -C %USERPROFILE%\Teraz-codzienny fetch origin main
'   git -C %USERPROFILE%\Teraz-codzienny checkout --detach origin/main
' Brak kopii = jak dawniej, serwer z katalogu tego skryptu.
' Wylaczenie: usun skrot z folderu Autostart.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
daily = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\Teraz-codzienny"
logDir = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Teraz"
logFile = logDir & "\serwer.log"

Sub WriteLog(msg)
  On Error Resume Next
  If Not fso.FolderExists(logDir) Then fso.CreateFolder(logDir)
  Set f = fso.OpenTextFile(logFile, 8, True)
  f.WriteLine Now & " autostart: " & msg
  f.Close
End Sub

Function RunGit(args)
  On Error Resume Next
  RunGit = sh.Run("cmd /c set GCM_INTERACTIVE=never&& set GIT_TERMINAL_PROMPT=0&& git -C """ & daily & """ " & args _
    & " >>""" & logFile & """ 2>&1", 0, True)
  If Err.Number <> 0 Then RunGit = -1
End Function

If fso.FileExists(daily & "\scripts\serve-local.mjs") Then
  If Not fso.FolderExists(logDir) Then fso.CreateFolder(logDir)
  rc = RunGit("fetch --quiet origin main")
  If rc <> 0 Then WriteLog "git fetch nieudany (kod " & rc & ") - kopia bez aktualizacji z GitHuba"
  rc = RunGit("checkout --detach --quiet origin/main")
  If rc <> 0 Then WriteLog "git checkout nieudany (kod " & rc & ") - zostaje dotychczasowa wersja"
  sh.Run "node """ & daily & "\scripts\serve-local.mjs"" 8173", 0, False
Else
  dir = fso.GetParentFolderName(WScript.ScriptFullName)
  sh.Run "node """ & dir & "\serve-local.mjs"" 8173", 0, False
End If
