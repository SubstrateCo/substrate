import { DeviceError } from "../errors.ts";
import { privateDirectory } from "./files.ts";
import { Effect } from "effect";
import { open, realpath, rm } from "node:fs/promises";
import { join } from "node:path";

/** Fail closed after an unclean exit: an operator must remove a stale lock. */
export const acquireDataLock = (directory: string) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: async () => {
        await privateDirectory(directory);
        const path = join(await realpath(directory), "daemon.lock");
        const handle = await open(path, "wx", 0o600);
        try {
          await handle.writeFile(JSON.stringify({ pid: process.pid }));
          await handle.sync();
        } catch (error) {
          await handle.close();
          await rm(path, { force: true });
          throw error;
        }
        return { path, handle };
      },
      catch: () =>
        new DeviceError({
          code: "DATA_DIRECTORY_LOCKED",
          message: "Data directory is already locked or inaccessible.",
        }),
    }),
    ({ path, handle }) =>
      Effect.promise(async () => {
        await handle.close();
        await rm(path, { force: true });
      }),
  );
