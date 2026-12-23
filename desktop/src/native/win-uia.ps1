param(
  [ValidateSet("inspect", "copy", "paste")]
  [string]$Action = "inspect"
)

$ErrorActionPreference = "SilentlyContinue"

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class EdithWin32 {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public const byte VK_CONTROL = 0x11;
  public const byte VK_C = 0x43;
  public const byte VK_V = 0x56;
  public const uint KEYEVENTF_KEYUP = 0x0002;

  public static void SendCtrlKey(byte vk) {
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(25);
    keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }
}
"@

if ($Action -eq "copy") {
  [EdithWin32]::SendCtrlKey([EdithWin32]::VK_C)
  Write-Output '{"ok":true}'
  exit 0
}

if ($Action -eq "paste") {
  [EdithWin32]::SendCtrlKey([EdithWin32]::VK_V)
  Write-Output '{"ok":true}'
  exit 0
}

# Action == inspect: return foreground process name, password status, and optional UIA selection
$appName = ""
$isPassword = $false
$selectedText = ""

try {
  $hwnd = [EdithWin32]::GetForegroundWindow()
  if ($hwnd -ne [IntPtr]::Zero) {
    [uint32]$procId = 0
    [void][EdithWin32]::GetWindowThreadProcessId($hwnd, [ref]$procId)
    if ($procId -gt 0) {
      $proc = Get-Process -Id $procId
      if ($proc) { $appName = $proc.ProcessName.ToLowerInvariant() }
    }
  }
} catch {}

try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
  if ($null -ne $focused) {
    $isPassword = [bool]$focused.Current.IsPassword
    $nameLower = ([string]$focused.Current.Name).ToLowerInvariant()
    $autoIdLower = ([string]$focused.Current.AutomationId).ToLowerInvariant()
    if ($nameLower -match "password|passcode|otp|one-time|pin code|cvv|security code" -or
        $autoIdLower -match "password|passcode|otp|pin|cvv") {
      $isPassword = $true
    }
    if (-not $isPassword) {
      $patternObj = $null
      if ($focused.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$patternObj)) {
        $sel = $patternObj.GetSelection()
        if ($sel -and $sel.Length -gt 0) {
          $selectedText = [string]$sel[0].GetText(2000)
        }
      }
    }
  }
} catch {}

$result = [PSCustomObject]@{
  appName      = $appName
  isPassword   = $isPassword
  selectedText = $selectedText
}
$result | ConvertTo-Json -Compress
