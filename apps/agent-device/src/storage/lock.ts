import { DeviceError } from "../errors.ts";
import { privateDirectory } from "./files.ts";
import { Effect } from "effect";
import { open, readFile, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/** Reclaim only locks whose recorded process is definitively gone. */
export const acquireDataLock = (directory: string) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: async () => {
        await privateDirectory(directory);
        const path = join(await realpath(directory), "daemon.lock");
        const handle = await open(path, "wx", 0o600).catch(async (error) => {
          if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
          const recorded = await readFile(path, "utf8");
          const { pid } = z
            .object({ pid: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) })
            .parse(JSON.parse(recorded));
          try {
            process.kill(pid, 0);
          } catch (cause) {
            if (!(cause instanceof Error && "code" in cause && cause.code === "ESRCH")) throw error;
            if ((await readFile(path, "utf8")) !== recorded) throw error;
            await rm(path);
            return open(path, "wx", 0o600);
          }
          throw error;
        });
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
