import { execFile } from "node:child_process";
import { chmod, lstat, mkdir } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function verifyWindowsAccess(path: string) {
  const literal = `'${path.replaceAll("'", "''")}'`;
  await run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `
    $ErrorActionPreference = 'Stop'
    $path = ${literal}
    $acl = if ([IO.Directory]::Exists($path)) {
      [IO.Directory]::GetAccessControl($path)
    } else {
      [IO.File]::GetAccessControl($path)
    }
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $allowed = @($sid, 'S-1-5-18', 'S-1-5-32-544')
    if ($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid) { exit 1 }
    foreach ($rule in $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])) {
      if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $allowed) { exit 1 }
    }
  `,
    ],
    { windowsHide: true, timeout: 5000 },
  );
}

export async function privateDirectory(path: string) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  if ((await lstat(path)).isSymbolicLink()) throw new Error("Private storage cannot be a symlink.");
  await chmod(path, 0o700);
  if (process.platform === "win32") {
    const { stdout } = await run("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
      windowsHide: true,
    });
    const sid = /S-1-\d+(?:-\d+)+/.exec(stdout)?.[0];
    if (!sid) throw new Error("Could not identify the Windows account.");
    await run("icacls.exe", [path, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`], {
      windowsHide: true,
    });
  }
}
