import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
let currentSid: Promise<string> | undefined;
const protectedDirectories = new Set<string>();

/** Node's chmod does not set Windows DACLs. Protect the directory and inherited child ACLs. */
export async function protectWindowsDirectory(path: string) {
  if (process.platform !== "win32" || protectedDirectories.has(path)) return;
  currentSid ??= run("whoami.exe", ["/user", "/fo", "csv", "/nh"], { windowsHide: true }).then(
    ({ stdout }) => {
      const sid = /S-1-\d+(?:-\d+)+/.exec(stdout)?.[0];
      if (!sid) throw new Error("Could not identify the Windows account for private storage.");
      return sid;
    },
  );
  const sid = await currentSid;
  await run("icacls.exe", [path, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`], {
    windowsHide: true,
  });
  protectedDirectories.add(path);
}
