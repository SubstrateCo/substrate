# Sample the packaged Electron processes. Private working set excludes shared Chromium pages.
param(
  [ValidateRange(1, 3600)][int]$Samples = 12,
  [ValidateRange(1, 60)][int]$IntervalSeconds = 2,
  [string]$Executable = "$env:LOCALAPPDATA\Programs\Substrate\Substrate.exe"
)

$ErrorActionPreference = "Stop"
$path = (Resolve-Path -LiteralPath $Executable).Path
$rows = for ($i = 1; $i -le $Samples; $i++) {
  if ($i -gt 1) { Start-Sleep -Seconds $IntervalSeconds }
  $roles = @{}
  foreach ($process in Get-CimInstance Win32_Process -Filter "Name='Substrate.exe'") {
    if ($process.ExecutablePath -ne $path) { continue }
    $role = "main"
    if ($process.CommandLine -match '--utility-sub-type=\S+\.mojom\.(\S+)') { $role = $Matches[1] }
    elseif ($process.CommandLine -match '--type=(\S+)') { $role = $Matches[1] }
    elseif ($process.CommandLine -match 'harness-worker') { $role = "harness" }
    $roles[$process.ProcessId] = $role
  }
  if (!$roles.Count) { throw "No running Substrate processes for $path" }
  $memory = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter "Name LIKE 'Substrate%'"
  $current = @($memory | Where-Object { $roles.ContainsKey($_.IDProcess) })
  if ($current.Count -ne $roles.Count) { throw "Process set changed during sample $i. Retry after startup." }
  $groups = $current | Group-Object { $roles[$_.IDProcess] } -AsHashTable -AsString
  $groups["Total"] = $current
  foreach ($group in $groups.GetEnumerator()) {
    [pscustomobject]@{
      Role = $group.Key
      PrivateRAM = ($group.Value | Measure-Object WorkingSetPrivate -Sum).Sum
      Commit = ($group.Value | Measure-Object PrivateBytes -Sum).Sum
    }
  }
}

foreach ($group in $rows | Group-Object Role) {
  $ram = $group.Group | Measure-Object PrivateRAM -Average -Maximum
  [pscustomobject]@{
    Role = $group.Name
    SamplesPresent = $group.Count
    MeanPrivateMiB = [math]::Round($ram.Average / 1MB, 1)
    PeakPrivateMiB = [math]::Round($ram.Maximum / 1MB, 1)
    MeanCommitMiB = [math]::Round(($group.Group | Measure-Object Commit -Average).Average / 1MB, 1)
  }
}
