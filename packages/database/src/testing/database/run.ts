import { createTestDatabases } from "./databases";
import { testDatabaseURL } from "./environment";
import { mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";

// Tests mostly wait for database round trips, so a worker per logical core keeps the cores busy.
// Each worker opens at most four connections, which keeps 16 workers under max_connections = 100.
const count = Number(
  process.env.TEST_DATABASE_SHARDS ?? Math.min(16, Math.max(1, availableParallelism() - 4)),
);
if (!Number.isInteger(count) || count < 1 || count > 16)
  throw new Error("TEST_DATABASE_SHARDS must be between 1 and 16.");
testDatabaseURL();
const args = process.argv.slice(2);
if (count === 1) {
  const child = Bun.spawn([process.execPath, "test", "--timeout", "30000", ...args], {
    stdout: "inherit",
    stderr: "inherit",
  });
  process.exitCode = await child.exited;
} else {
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
            `--parallel=${count}`,
            // Files share the modules and the connection pool their worker loaded.
            "--no-isolate",
            "--timings=node_modules/.cache/test-timings.json",
            "--update-timings",
            ...args,
          ],
          {
            env: { ...process.env, TEST_DATABASE_WORKER_URLS: databases.connections.join(" ") },
            stdout: "inherit",
            stderr: "inherit",
          },
        );
      process.exitCode = child ? await child.exited : 130;
    } finally {
      await databases.close();
    }
  } finally {
    process.off("SIGINT", cancel);
  }
}
