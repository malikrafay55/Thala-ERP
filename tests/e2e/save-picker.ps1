# Exercise only the disposable QA process's native Save As dialog.
param([int]$QaProcess,[string]$Destination)
$ErrorActionPreference = 'Stop'
$folder = Split-Path -Parent $Destination
if ((Split-Path -Leaf $folder) -notlike 'thalas-qa-csv-*' -or
    (Split-Path -Leaf $Destination) -notmatch '^qa-native-\d+\.csv$' -or
    (Test-Path -LiteralPath $Destination) -or
    (Get-Process -Id $QaProcess).ProcessName -ne 'qa') { throw 'Unexpected QA target' }
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class QaSave {
    delegate bool Callback(IntPtr window,IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr window,Callback callback,IntPtr param);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder value,int max);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h,int msg,IntPtr wp,StringBuilder value);
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr window,int id);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window,int msg,IntPtr wp,IntPtr lp);
    public static bool Complete(IntPtr window,string destination){
        var button=GetDlgItem(window,1);
        if(button==IntPtr.Zero)return false;
        bool ok=false;
        EnumChildWindows(window,delegate(IntPtr child,IntPtr p) {
            var text=new StringBuilder(1024);
            GetClassName(child,text,1024);
            if(text.ToString()!="Edit")return true;
            SendMessage(child,13,(IntPtr)1024,text);
            if(!System.Text.RegularExpressions.Regex.IsMatch(text.ToString(),@"^Children_by_Area_\d{4}-\d\d-\d\d(\.csv)?$"))return true;
            SendMessage(child,12,IntPtr.Zero,new StringBuilder(destination));
            SendMessage(child,13,(IntPtr)1024,text);
            if(text.ToString()==destination)ok=PostMessage(button,245,IntPtr.Zero,IntPtr.Zero);
            return false;
        },IntPtr.Zero);
        return ok;
    }
}
"@
$root = [System.Windows.Automation.AutomationElement]::RootElement
$condition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $QaProcess)
$deadline = [DateTime]::UtcNow.AddSeconds(9)
do {
    Start-Sleep -Milliseconds 250
    $windows=$root.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
    $dialog = $windows | Where-Object {$_.Current.ClassName -eq '#32770'} | Select-Object -First 1
    if (!$dialog -or $dialog.Current.ClassName -ne '#32770') { continue }
    $handle=[IntPtr]$dialog.Current.NativeWindowHandle
    if ([QaSave]::Complete($handle,$Destination)) {exit 0}
} while ([DateTime]::UtcNow -lt $deadline)
throw 'QA save picker not located'
