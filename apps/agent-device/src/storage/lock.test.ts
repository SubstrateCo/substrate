import { temporaryDirectory } from "../test-support.ts";
import { acquireDataLock } from "./lock.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

test("a live daemon's lock rejects a duplicate and preserves the original lock", async () => {
  const directory = await temporaryDirectory();
  const path = join(directory.path, "daemon.lock");
  await writeFile(path, JSON.stringify({ pid: process.pid }));
  try {
    const result = await Effect.runPromise(
      Effect.scoped(acquireDataLock(directory.path)).pipe(Effect.result),
    );
    expect(result._tag).toBe("Failure");
    expect(JSON.parse(await readFile(path, "utf8")).pid).toBe(process.pid);
  } finally {
    await directory.close();
  }
});

test("a dead daemon's recorded PID is reclaimed and the replacement lock is released", async () => {
  const directory = await temporaryDirectory();
  const path = join(directory.path, "daemon.lock");
  const child = Bun.spawn([process.execPath, "-e", "process.exit(0)"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  await child.exited;
  await writeFile(path, JSON.stringify({ pid: child.pid }));
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* acquireDataLock(directory.path);
          const recorded = yield* Effect.promise(() => readFile(path, "utf8"));
          expect(JSON.parse(recorded).pid).toBe(process.pid);
        }),
      ),
    );
    expect(await Bun.file(path).exists()).toBe(false);
  } finally {
    await directory.close();
  }
});
