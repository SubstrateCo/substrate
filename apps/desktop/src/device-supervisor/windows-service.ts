import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const run = promisify(execFile);
const taskOutput = z.object({
  executable: z.string(),
  arguments: z.string(),
  userId: z.string(),
  currentUserId: z.string().regex(/^S-\d+(?:-\d+)+$/),
});
const quote = (value: string) =>
  '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, "$1$1") + '"';

/** Query only: callers must also verify their persisted shell ownership record. */
export async function verifyWindowsDeviceService(
  expected: { executable: string; dataDir: string; apiUrl?: string; bootstrapFile: string },
  query = async () =>
    (
      await run(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `
            $ErrorActionPreference = 'Stop'
            $task = Get-ScheduledTask -TaskName 'Substrate Agent Device' -TaskPath '\\'
            $actions = @($task.Actions)
            if ($actions.Count -ne 1) { throw 'Unexpected device service actions.' }
            $user = $task.Principal.UserId
            if ($user -notmatch '^S-\\d') {
              $user = ([System.Security.Principal.NTAccount]$user).Translate([System.Security.Principal.SecurityIdentifier]).Value
            }
            [pscustomobject]@{
              executable = $actions[0].Execute
              arguments = $actions[0].Arguments
              userId = $user
              currentUserId = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
            } | ConvertTo-Json -Compress
          `,
        ],
        {
          windowsHide: true,
          timeout: 10_000,
          maxBuffer: 64 * 1024,
          env: Object.fromEntries(
            Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "psmodulepath"),
          ),
        },
      )
    ).stdout,
) {
  const task = taskOutput.parse(JSON.parse(await query()));
  const prefix = ["serve", "--data-dir", expected.dataDir, "--api-url"].map(quote).join(" ") + " ";
  const suffix = " " + ["--local-bootstrap-file", expected.bootstrapFile].map(quote).join(" ");
  if (!task.arguments.startsWith(prefix) || !task.arguments.endsWith(suffix))
    throw new Error("The background task is not this shell's device service.");
  const apiArgument = task.arguments.slice(prefix.length, -suffix.length);
  if (!/^"[^"\\]*"$/.test(apiArgument))
    throw new Error("The background task is not this shell's device service.");
  const apiUrl = apiArgument.slice(1, -1);
  const origin = new URL(apiUrl);
  if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.origin !== apiUrl ||
    (expected.apiUrl !== undefined && expected.apiUrl !== apiUrl)
  )
    throw new Error("The background task is not this shell's device service.");
  const args = [
    "serve",
    "--data-dir",
    expected.dataDir,
    "--api-url",
    apiUrl,
    "--local-bootstrap-file",
    expected.bootstrapFile,
  ]
    .map(quote)
    .join(" ");
  if (
    task.userId !== task.currentUserId ||
    win32.normalize(task.executable).toLowerCase() !==
      win32.normalize(expected.executable).toLowerCase() ||
    task.arguments !== args
  )
    throw new Error("The background task is not this shell's device service.");
  return { apiUrl };
}
