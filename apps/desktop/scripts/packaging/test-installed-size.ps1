# Run against a completed Windows install on NTFS, with the matching unpacked release.
param(
  [Parameter(Mandatory)][string]$Installed,
  [Parameter(Mandatory)][string]$Unpacked,
  [int]$EstimatedSizeKiB
)

$ErrorActionPreference = "Stop"
Add-Type @'
using System.Runtime.InteropServices;
public static class Allocation {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern uint GetCompressedFileSizeW(string path, out uint high);
}
'@

$root = (Resolve-Path -LiteralPath $Unpacked).Path
$logical = 0L
$allocated = 0L
foreach ($file in Get-ChildItem -LiteralPath $root -File -Recurse) {
  $target = Join-Path $Installed $file.FullName.Substring($root.Length)
  if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $target).Hash) {
    throw "Installed contents differ: $target"
  }
  [uint32]$high = 0
  $low = [Allocation]::GetCompressedFileSizeW((Resolve-Path -LiteralPath $target).Path, [ref]$high)
  if ($low -eq [uint32]::MaxValue) { throw "Cannot measure $target" }
  $logical += $file.Length
  $allocated += ([long]$high -shl 32) + $low
}
Write-Output "Release bytes: $logical; installed allocation: $allocated"
if (!$logical -or $allocated -gt $logical * 0.60) {
  throw "The installed payload must save at least 40% of the unpacked bytes."
}
if ($PSBoundParameters.ContainsKey("EstimatedSizeKiB")) {
  # Allow for per-file rounding and installer metadata outside the unpacked payload.
  if ([Math]::Abs($EstimatedSizeKiB * 1KB - $allocated) -gt 1MB) {
    throw "Installed apps reports $EstimatedSizeKiB KiB for $allocated bytes."
  }
}
