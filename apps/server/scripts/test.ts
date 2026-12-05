import { createTestDatabases } from "../../../packages/database/src/testing/database/databases";
import { mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";

const args = process.argv.slice(2);
// Path filters replace the default roots; otherwise "src" would still match every file.
const roots = args.some((arg) => !arg.startsWith("-")) ? [] : ["src", "scripts"];
const count = Number(
  process.env.TEST_DATABASE_SHARDS ?? Math.min(8, Math.ceil(availableParallelism() / 2)),
);
if (!Number.isInteger(count) || count < 1 || count > 8)
  throw new Error("TEST_DATABASE_SHARDS must be between 1 and 8.");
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
                // Each worker loads the module graph and its database pool once, not once per file.
                "--no-isolate",
                "--timings=node_modules/.cache/test-timings.json",
                "--update-timings",
              ]),
          ...roots,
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
    process.exitCode = child ? await child.exited : 130;
  } finally {
    await databases.close();
  }
} finally {
  process.off("SIGINT", cancel);
}
