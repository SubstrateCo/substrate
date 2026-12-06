import { createTestDatabases } from "./databases";
import { mkdirSync } from "node:fs";

/**
 * Runs `bun test` on `count` fresh test databases: in one process for one database, otherwise
 * with one worker per database. Returns the test run's exit code, or 130 when interrupted.
 */
export async function runTestShards(count: number, args: string[]) {
  // Bun gives the slowest files to the workers first when it knows the last durations.
  mkdirSync("node_modules/.cache", { recursive: true });
  const interrupt = new AbortController();
  let child: Bun.Subprocess | undefined;
  const cancel = () => {
    interrupt.abort();
    child?.kill();
  };
  process.on("SIGINT", cancel);
  try {
    const databases = await createTestDatabases(count);
    try {
      if (!interrupt.signal.aborted)
        child = Bun.spawn(
          [
            process.execPath,
            "test",
            "--timeout",
            "30000",
            ...(count === 1
              ? []
              : [
                  `--parallel=${count}`,
                  // Each worker loads the module graph and its database pool once, not per file.
                  "--no-isolate",
                  "--timings=node_modules/.cache/test-timings.json",
                  "--update-timings",
                ]),
            ...args,
          ],
          {
            env:
              count === 1
                ? { ...process.env, TEST_DATABASE_URL: databases.connections[0] }
                : { ...process.env, TEST_DATABASE_WORKER_URLS: databases.connections.join(" ") },
            stdout: "inherit",
            stderr: "inherit",
          },
        );
      return child ? await child.exited : 130;
    } finally {
      await databases.close();
    }
  } finally {
    process.off("SIGINT", cancel);
  }
}
