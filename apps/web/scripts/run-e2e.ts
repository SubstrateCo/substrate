import {
  buildBackendHashIndex,
  buildFrontendHashIndex,
  computeSpecCacheKey,
  createRuntimeFileHasher,
  defaultCacheDir,
  hasSpecPass,
  hashSpecClosure,
  readSpecTrace,
  recordSpecPass,
  traceFromRunResult,
  type SpecRunResult,
} from "./e2e-cache";
import { e2eDistDir, ensureBuiltBundle } from "./start-e2e";
import { Glob } from "bun";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

const webDir = resolve(import.meta.dir, "..");
const repoRoot = resolve(import.meta.dir, "../../..");
const rawArgs = process.argv.slice(2);
const args = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;

const turboCommand = ["turbo", "run", "test:e2e", "--filter=@substrate/web"];

async function runTurbo(options: string[]) {
  return Bun.spawn([...turboCommand, ...options], {
    cwd: repoRoot,
    stdout: "inherit",
    stderr: "inherit",
  }).exited;
}

const hasFlag = (names: string[]) =>
  args.some((arg) => names.some((name) => arg === name || arg.startsWith(`${name}=`)));

const forced =
  Boolean(process.env.TURBO_FORCE) || hasFlag(["--force", "-f"]) || process.env.E2E_FORCE === "1";
const capture = Boolean(
  process.env.E2E_RECORD_VIDEO ||
  process.env.E2E_CAPTURE_SCREENSHOTS ||
  process.env.E2E_SCREENSHOTS_DIR,
);
const useTurboDirect =
  Boolean(process.env.CI) || Boolean(process.env.TURBO_CACHE) || process.env.E2E_USE_TURBO === "1";

// CI, explicit Turbo caching, or artifact capture retain the original Turbo invocation.
if (useTurboDirect || capture) {
  process.exit(await runTurbo(args));
}

const nonCacheableExactFlags = new Set([
  "-g",
  "--grep",
  "--grep-invert",
  "--shard",
  "--project",
  "--list",
  "--ui",
  "--debug",
  "--headed",
]);
const nonCacheablePrefixFlags = ["--grep=", "--grep-invert=", "--shard=", "--project="];
const valueFlags = new Set([
  "-g",
  "--grep",
  "--grep-invert",
  "--shard",
  "--project",
  "--reporter",
  "-j",
  "--workers",
]);

function isNonCacheableFlag(arg: string) {
  return (
    nonCacheableExactFlags.has(arg) ||
    nonCacheablePrefixFlags.some((prefix) => arg.startsWith(prefix))
  );
}

// Separate Playwright flags from positional spec/directory filters.
const playwrightFlags: string[] = [];
const positionals: string[] = [];
let hasNonCacheableFilter = false;
for (let i = 0; i < args.length; i++) {
  const arg = args[i]!;
  if (arg === "--" || arg === "--force" || arg === "-f") continue;
  if (arg.startsWith("-")) {
    playwrightFlags.push(arg);
    if (isNonCacheableFlag(arg)) hasNonCacheableFilter = true;
    // Consume the flag's value if passed as a separate token.
    if (valueFlags.has(arg) && i + 1 < args.length) {
      playwrightFlags.push(args[++i]!);
    }
  } else {
    positionals.push(arg);
  }
}

// Expand positional filters (files, directories, or substrings) to canonical `e2e/.../*.spec.ts` paths.
const allSpecs = [...new Glob("e2e/**/*.spec.ts").scanSync({ cwd: webDir, onlyFiles: true })]
  .map((f) => f.replaceAll("\\", "/"))
  .sort();

function resolveTargetSpecs(): string[] | null {
  if (!positionals.length) return allSpecs;
  const matched = new Set<string>();
  for (const raw of positionals) {
    // Line-number filters (`foo.spec.ts:42`) run a subset of tests in a file; never cache them.
    if (/:\d+$/.test(raw)) return null;
    const normalized = raw
      .replaceAll("\\", "/")
      .replace(/^\.\//, "")
      .replace(/^apps\/web\//, "");
    const abs = resolve(webDir, normalized);
    if (existsSync(abs)) {
      const stat = statSync(abs);
      if (stat.isFile()) {
        const rel = relative(webDir, abs).replaceAll("\\", "/");
        if (rel.endsWith(".spec.ts")) matched.add(rel);
      } else if (stat.isDirectory()) {
        const prefix = `${relative(webDir, abs).replaceAll("\\", "/").replace(/\/$/, "")}/`;
        for (const spec of allSpecs) if (spec.startsWith(prefix)) matched.add(spec);
      }
      continue;
    }
    for (const spec of allSpecs) {
      if (spec.includes(normalized)) matched.add(spec);
    }
  }
  return matched.size ? [...matched].sort() : null;
}

const targetSpecs = hasNonCacheableFilter ? null : resolveTargetSpecs();
if (!targetSpecs) {
  const pwArgs = [...playwrightFlags, ...positionals];
  const code = await Bun.spawn(["bun", "run", "test:e2e", ...pwArgs], {
    cwd: webDir,
    stdout: "inherit",
    stderr: "inherit",
  }).exited;
  process.exit(code);
}

// Ensure the deterministic E2E Vite bundle exists so we can hash emitted JS/CSS chunks accurately.
await ensureBuiltBundle();

const cacheDir = defaultCacheDir(webDir);
const runtimeHasher = createRuntimeFileHasher(join(cacheDir, "transpile-v2.json"));
const frontend = buildFrontendHashIndex(e2eDistDir);
const backend = buildBackendHashIndex(repoRoot, cacheDir, runtimeHasher);

const specClosures = new Map<string, string>();
const pending: string[] = [];
for (const spec of targetSpecs) {
  const closure = hashSpecClosure(webDir, repoRoot, spec, runtimeHasher);
  specClosures.set(spec, closure);
  if (forced) {
    pending.push(spec);
    continue;
  }
  const trace = readSpecTrace(cacheDir, spec);
  if (!trace) {
    pending.push(spec);
    continue;
  }
  const key = computeSpecCacheKey({
    specRel: spec,
    specClosureHash: closure,
    trace,
    frontend,
    backend,
  });
  if (!hasSpecPass(cacheDir, spec, key)) pending.push(spec);
}
runtimeHasher.save();

console.log(
  `E2E cache: ${targetSpecs.length - pending.length}/${targetSpecs.length} specs cached${pending.length ? ` (${pending.length} to run)` : ""}.`,
);
if (!pending.length) process.exit(0);

const traceDir = join(tmpdir(), `substrate-e2e-trace-${crypto.randomUUID()}`);
mkdirSync(traceDir, { recursive: true });

const isFullSuite = pending.length === allSpecs.length;
const pwArgs = [
  ...playwrightFlags,
  ...(isFullSuite && !positionals.length ? ["--forbid-only"] : []),
  ...(isFullSuite ? [] : pending),
];

let status = 1;
try {
  status = await Bun.spawn(["bun", "run", "test:e2e", ...pwArgs], {
    cwd: webDir,
    env: {
      ...process.env,
      E2E_TRACE_DIR: traceDir,
    },
    stdout: "inherit",
    stderr: "inherit",
  }).exited;

  // Record every passing spec into the content-addressed cache, even on partial suite failure.
  const resultsPath = join(traceDir, "results.json");
  if (existsSync(resultsPath)) {
    const results: Record<string, SpecRunResult> = JSON.parse(readFileSync(resultsPath, "utf8"));
    let recorded = 0;
    for (const [spec, result] of Object.entries(results)) {
      if (!result.passed) continue;
      const closure =
        specClosures.get(spec) ?? hashSpecClosure(webDir, repoRoot, spec, runtimeHasher);
      const trace = traceFromRunResult(result, frontend);
      const key = computeSpecCacheKey({
        specRel: spec,
        specClosureHash: closure,
        trace,
        frontend,
        backend,
      });
      recordSpecPass(cacheDir, spec, trace, key);
      recorded++;
    }
    if (recorded > 0) {
      console.log(`E2E cache: recorded ${recorded}/${pending.length} passing specs.`);
    }
  }
} finally {
  rmSync(traceDir, { recursive: true, force: true });
}

process.exit(status);
