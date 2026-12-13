import { groupKeys } from "./e2e-groups";
import { join } from "node:path";

const command = ["turbo", "run", "test:e2e", "--filter=@substrate/web"];
const args = process.argv.slice(2);

async function run(options: string[]) {
  return Bun.spawn([...command, ...options], { stdout: "inherit", stderr: "inherit" }).exited;
}

// Explicit filters, --force, CI and artifact capture retain the original Turbo invocation.
// Never let a partial run populate the local group cache.
const customCache = process.env.TURBO_FORCE || process.env.TURBO_CACHE;
const capture =
  process.env.E2E_RECORD_VIDEO ||
  process.env.E2E_CAPTURE_SCREENSHOTS ||
  process.env.E2E_SCREENSHOTS_DIR;
if (args.length || process.env.CI || customCache) process.exit(await run(args));
if (capture) process.exit(await run([]));

const dry = Bun.spawn([...command, "--dry=json"], { stdout: "pipe", stderr: "inherit" });
const json = await new Response(dry.stdout).text();
if (await dry.exited) process.exit(1);
const {
  tasks,
}: {
  tasks: { taskId: string; hash: string | null; inputs: Record<string, string> }[];
} = JSON.parse(json);
const shared = tasks.find((task) => task.taskId === "@substrate/web#e2e-shared")?.hash;
const suite = tasks.find((task) => task.taskId === "@substrate/web#test:e2e");
if (!shared || !suite) process.exit(await run([]));
const keys = groupKeys(shared, suite.inputs);
if (!keys.size) process.exit(await run([]));

const pending: string[] = [];
const cache = (group: string) =>
  Bun.file(join(import.meta.dir, "../node_modules/.cache/e2e-groups", group));
for (const [group, key] of keys) {
  const file = cache(group);
  if (!(await file.exists()) || (await file.text()) !== key) pending.push(group);
}
console.log(`E2E groups: ${keys.size - pending.length}/${keys.size} cached.`);
if (!pending.length) process.exit(0);

// One Playwright process owns the database reset, servers, worker pool and report.
// Pass the selection to Turbo too, so a subset never replaces a full-suite result.
const filters = pending.length === keys.size ? [] : pending.map((group) => `e2e/${group}/`);
const status = await run(["--", "--forbid-only", ...filters]);
if (status === 0) {
  for (const group of pending) await Bun.write(cache(group), keys.get(group)!);
}
process.exit(status);
