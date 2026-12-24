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
    [DllImport("user32.dll",EntryPoint="SendMessageW")] static extern IntPtr SendControl(IntPtr h,int msg,IntPtr wp,IntPtr lp);
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr window,int id);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window,int msg,IntPtr wp,IntPtr lp);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
    public static bool Complete(IntPtr window,string destination){
        var button=GetDlgItem(window,1);
        if(button==IntPtr.Zero || !IsWindowEnabled(window) || !IsWindowVisible(window)
           || !IsWindowEnabled(button)) return false;
        bool ok=false;
        EnumChildWindows(window,delegate(IntPtr child,IntPtr p) {
            var text=new StringBuilder(1024);
            GetClassName(child,text,1024);
            if(text.ToString()!="Edit")return true;
            SendMessage(child,13,(IntPtr)1024,text);
            // Quotes force the exact name even when Explorer hides known extensions.
            var requested = (char)34 + destination + (char)34;
            if(text.ToString()!=requested && text.ToString()!=destination && !System.Text.RegularExpressions.Regex.IsMatch(text.ToString(),@"^Children_by_Area_\d{4}-\d\d-\d\d(\.csv)?$"))return true;
            // WM_SETTEXT can leave the shell's selected name unchanged even
            // though the edit box echoes the new text. Focus this dialog's
            // filename field and send the edit notifications a user produces.
            SendControl(window,0x0028,child,(IntPtr)1); // WM_NEXTDLGCTL
            System.Threading.Thread.Sleep(150);
            SendControl(child,0x00B1,IntPtr.Zero,(IntPtr)(-1)); // EM_SETSEL
            foreach(char c in requested)
                SendControl(child,0x0102,(IntPtr)(int)c,IntPtr.Zero); // WM_CHAR
            System.Threading.Thread.Sleep(650);
            SendMessage(child,13,(IntPtr)1024,text);
            // Send the Save command directly to this dialog. BM_CLICK can be ignored
            // by an inactive window on a non-interactive Windows runner.
            if(text.ToString()==requested && IsWindowEnabled(button))
                ok=PostMessage(window,0x0111,(IntPtr)1,button);
            return false;
        },IntPtr.Zero);
        return ok;
    }
}
"@
$root = [System.Windows.Automation.AutomationElement]::RootElement
$condition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $QaProcess)
$deadline = [DateTime]::UtcNow.AddSeconds(20)
do {
    Start-Sleep -Milliseconds 250
    $windows=$root.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
    $dialog = $windows | Where-Object {$_.Current.ClassName -eq '#32770'} | Select-Object -First 1
    if (!$dialog -or $dialog.Current.ClassName -ne '#32770') { continue }
    $handle=[IntPtr]$dialog.Current.NativeWindowHandle
    # Wait for the shell to initialise the folder and filename controls.
    Start-Sleep -Milliseconds 750
    if ([QaSave]::Complete($handle,$Destination)) {
        for ($i=0; $i -lt 12; $i++) {
            Start-Sleep -Milliseconds 125
            if (![QaSave]::IsWindow($handle)) {
                Write-Output 'QA save dialog closed'
                exit 0
            }
        }
        Write-Output 'QA save dialog still open'
    }
} while ([DateTime]::UtcNow -lt $deadline)
throw 'The QA save picker did not open and close as expected'
