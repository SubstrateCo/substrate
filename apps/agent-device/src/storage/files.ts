import { protectWindowsDirectory } from "./permissions.ts";
import { mkdir, open, rename, rm, lstat, chmod } from "node:fs/promises";
import { dirname } from "node:path";

export async function privateDirectory(path: string) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  if ((await lstat(path)).isSymbolicLink()) throw new Error("Storage cannot be a symlink.");
  await chmod(path, 0o700);
  await protectWindowsDirectory(path);
}

export async function atomicWrite(path: string, value: string) {
  await privateDirectory(dirname(path));
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  const file = await open(temporary, "wx", 0o600);
  try {
    await file.writeFile(value, "utf8");
    await file.sync();
  } finally {
    await file.close();
  }
  try {
    await rename(temporary, path);
    if (process.platform !== "win32") {
      const directory = await open(dirname(path), "r");
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    }
  } finally {
    await rm(temporary, { force: true });
  }
}
