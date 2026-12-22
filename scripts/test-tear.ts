import { $, Glob } from "bun";

const args = Bun.argv.slice(2);
// Tear's default discovery skips deeply nested models.
const targets = args.some((arg) => arg.endsWith(".tear.ts"))
  ? []
  : [...new Glob("{apps,packages}/*/src/**/*.tear.ts").scanSync()].sort();

// Database models reset the same PostgreSQL fixtures.
const result = await $`tear test --jobs 1 ${targets} ${args}`.nothrow();
process.exitCode = result.exitCode;
