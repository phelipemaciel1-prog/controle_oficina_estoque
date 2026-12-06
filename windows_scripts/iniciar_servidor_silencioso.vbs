Option Explicit

Dim shell, fileSystem, appDirectory, executablePath, processEnvironment
Set shell = CreateObject("WScript.Shell")
Set fileSystem = CreateObject("Scripting.FileSystemObject")

appDirectory = fileSystem.GetParentFolderName(WScript.ScriptFullName)
executablePath = fileSystem.BuildPath(appDirectory, "ControleEstoqueTEC.exe")
Set processEnvironment = shell.Environment("PROCESS")
processEnvironment("TEC_NO_BROWSER") = "1"
shell.CurrentDirectory = appDirectory
shell.Run """" & executablePath & """", 0, False
