param([Parameter(Mandatory=$true)][long]$WindowHandle)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class CaptionHitTest {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr window, ref Point point);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
'@
$handle = [IntPtr]::new($WindowHandle)
$rect = [CaptionHitTest+Rect]::new()
[CaptionHitTest]::GetClientRect($handle, [ref]$rect) | Out-Null
$results = foreach ($offset in @(115, 69, 23, ($rect.Right - 100))) {
  $point = [CaptionHitTest+Point]::new()
  $point.X = $rect.Right - $offset
  $point.Y = 22
  [CaptionHitTest]::ClientToScreen($handle, [ref]$point) | Out-Null
  # Buttons must be HTCLIENT (1); the ordinary titlebar must stay HTCAPTION (2).
  [CaptionHitTest]::SendMessage($handle, 0x84, [IntPtr]::Zero,
    [IntPtr]::new(($point.Y -shl 16) -bor ($point.X -band 65535))).ToInt64()
}
ConvertTo-Json -InputObject @($results) -Compress
