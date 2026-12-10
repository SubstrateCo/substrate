import { runTestShards } from "../../../packages/database/src/testing/database/shards";
import { testEnvironment } from "./test-environment";
import { availableParallelism } from "node:os";

Object.assign(process.env, testEnvironment);

const args = process.argv.slice(2);
// Path filters replace the default roots; otherwise "src" would still match every file.
const roots = args.some((arg) => !arg.startsWith("-")) ? [] : ["src", "scripts"];
const count = Number(
  process.env.TEST_DATABASE_SHARDS ?? Math.min(8, Math.ceil(availableParallelism() / 2)),
);
if (!Number.isInteger(count) || count < 1 || count > 8)
  throw new Error("TEST_DATABASE_SHARDS must be between 1 and 8.");
process.exitCode = await runTestShards(count, [...roots, ...args]);
