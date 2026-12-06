import { testDatabaseURL } from "./environment";
import { runTestShards } from "./shards";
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
  // One shard runs on TEST_DATABASE_URL itself.
  const child = Bun.spawn([process.execPath, "test", "--timeout", "30000", ...args], {
    stdout: "inherit",
    stderr: "inherit",
  });
  process.exitCode = await child.exited;
} else process.exitCode = await runTestShards(count, args);
