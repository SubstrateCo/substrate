import { pickTargets } from "../src/targets.ts";
import { createHash, randomUUID } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";

export interface IsolatedTrialInput {
  kind: "tools" | "evolution";
  scenario: string;
  model: string;
  seed: number;
  amnesia: boolean;
  out: string;
}

const root = resolve(import.meta.dirname, "../../..");
const canonicalPath = (path: string) =>
  process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path);
const gradeSchema = z
  .object({
    scenario: z.string(),
    model: z.string(),
    success: z.boolean(),
    checks: z.array(z.looseObject({ name: z.string(), pass: z.boolean() })),
    record: z.looseObject({}),
  })
  .loose();
type TrialGrade = z.infer<typeof gradeSchema>;

export function trialArguments(input: IsolatedTrialInput): string[] {
  z.enum(["tools", "evolution"]).parse(input.kind);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(input.scenario))
    throw new Error("Choose exactly one scenario.");
  if (pickTargets(input.model).length !== 1) throw new Error("Choose exactly one known model.");
  if (!Number.isSafeInteger(input.seed)) throw new Error("Seed must be a safe integer.");
  z.boolean().parse(input.amnesia);
  if (input.amnesia && input.kind !== "evolution")
    throw new Error("Amnesia applies only to evolution trials.");
  return [
    input.kind === "tools"
      ? "tooling/agent-evals/src/cli.ts"
      : "tooling/agent-evals/src/evolution/cli.ts",
    input.kind === "tools" ? "--scenarios" : "--careers",
    input.scenario,
    "--label",
    "trial",
    "--models",
    input.model,
    "--concurrency",
    "1",
    "--repeat",
    "1",
    ...(input.amnesia ? ["--amnesia"] : []),
  ];
}

export function snapshotPathAllowed(path: string): boolean {
  const parts = path.replaceAll("\\", "/").split("/");
  const sourceIndex = parts.indexOf("src");
  if (
    parts.some(
      (part, index) =>
        !part ||
        part === ".." ||
        part.startsWith(".") ||
        part === "node_modules" ||
        ((sourceIndex < 0 || index < sourceIndex) &&
          /^(dist|out|build|coverage|reports?|artifacts?|vendor)$/i.test(part)),
    )
  )
    return false;
  const name = parts.at(-1) ?? "";
  if (/\.(pem|key|p12|pfx|db|sqlite|sqlite3|log|zip|tar|gz)$/i.test(name)) return false;
  if (/^(auth|credentials|summary)\.json$/i.test(name)) return false;
  if (parts.length === 1)
    return /^(package\.json|bun\.lock|tsconfig(?:\.[\w-]+)?\.json)$/.test(name);
  return (
    ["apps", "packages", "tooling", "patches"].includes(parts[0] ?? "") &&
    /\.(ts|tsx|js|jsx|mjs|cjs|json|toml|sql|sh|yaml|yml|css|html|patch|md|svg)$/.test(name)
  );
}

async function snapshot(directory: string) {
  const process = Bun.spawn(
    ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [files, error, code] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ]);
  if (code !== 0) throw new Error(`Cannot list eval sources: ${error}`);
  const pending: string[] = [...new Set<string>(files.split("\0").filter(snapshotPathAllowed))];
  const directories = new Map<string, Promise<void>>();
  let next = 0;
  async function worker() {
    for (;;) {
      const file = pending.at(next++);
      if (!file) return;
      const source = join(root, file);
      const parent = dirname(source);
      let ready = directories.get(parent);
      if (!ready) {
        ready = (async () => {
          if (canonicalPath(await realpath(parent)) !== canonicalPath(parent))
            throw new Error(`Source escapes checkout: ${file}`);
          await mkdir(dirname(join(directory, file)), { recursive: true });
        })();
        directories.set(parent, ready);
      }
      await ready;
      const info = await lstat(source);
      if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Unsafe source file: ${file}`);
      await copyFile(source, join(directory, file));
    }
  }
  // Settle every copy before the caller can remove the snapshot on failure.
  const copied = await Promise.allSettled(Array.from({ length: 16 }, worker));
  for (const result of copied) if (result.status === "rejected") throw result.reason;
}

const authVariables = {
  claude: "EVALS_CLAUDE_CREDENTIALS",
  opencode: "EVALS_OPENCODE_AUTH",
  codex: "EVALS_CODEX_AUTH",
};

export async function credentials(
  family: keyof typeof authVariables,
  directory: string,
  env: NodeJS.ProcessEnv,
) {
  const variable = authVariables[family];
  const source = env[variable];
  if (!source || !isAbsolute(source))
    throw new Error(`Set ${variable} to an absolute credential JSON path.`);
  const raw: unknown = JSON.parse(await readFile(source, "utf8"));
  if (family === "codex") {
    const auth = z
      .object({
        auth_mode: z.literal("chatgpt"),
        tokens: z.object({
          access_token: z.string().min(1),
          id_token: z.string().min(1),
          account_id: z.string().min(1),
        }),
        last_refresh: z.string().optional(),
      })
      .safeParse(raw);
    if (!auth.success) throw new Error("Expected a Codex ChatGPT sign-in.");
    const { tokens } = auth.data;
    let expires: number;
    try {
      const payload = tokens.access_token.split(".")[1]!;
      expires = z
        .object({ exp: z.number() })
        .parse(JSON.parse(Buffer.from(payload, "base64url").toString())).exp;
    } catch {
      throw new Error("Cannot check Codex sign-in expiry.");
    }
    if (expires * 1000 < Date.now() + 90 * 60_000)
      throw new Error("Renew the Codex sign-in before starting a trial.");
    // The disposable worker must never rotate the desktop's refresh token.
    await writeFile(
      join(directory, "codex-auth.json"),
      JSON.stringify({
        ...auth.data,
        tokens: { ...tokens, refresh_token: "" },
      }),
      { mode: 0o644 },
    );
  } else if (family === "claude") {
    const parsed = z
      .object({
        claudeAiOauth: z.object({
          accessToken: z.string().min(1),
          refreshToken: z.string().min(1),
          expiresAt: z.number(),
          scopes: z.array(z.string()).optional(),
          subscriptionType: z.string().nullable().optional(),
          rateLimitTier: z.string().nullable().optional(),
        }),
      })
      .parse(raw);
    if (parsed.claudeAiOauth.expiresAt < Date.now() + 90 * 60_000)
      throw new Error("Renew the Claude sign-in before starting a trial.");
    // The 0700 temporary parent protects host access. The non-root container must read the bind mount.
    await writeFile(join(directory, "claude-credentials.json"), JSON.stringify(parsed), {
      mode: 0o644,
    });
  } else {
    const parsed = z
      .object({
        openai: z.object({
          type: z.literal("oauth"),
          access: z.string().min(1),
          refresh: z.string().min(1),
          expires: z.number(),
          accountId: z.string().optional(),
        }),
      })
      .parse(raw);
    if (parsed.openai.expires < Date.now() + 90 * 60_000)
      throw new Error("Renew the OpenAI sign-in before starting a trial.");
    await writeFile(join(directory, "opencode-auth.json"), JSON.stringify(parsed), { mode: 0o644 });
  }
}

interface RunnerDependencies {
  snapshot: (directory: string) => Promise<void>;
  credentials: typeof credentials;
  command: (
    args: string[],
    env: NodeJS.ProcessEnv,
    log: string,
    timeout: number,
  ) => Promise<number>;
  env: NodeJS.ProcessEnv;
}

async function command(args: string[], env: NodeJS.ProcessEnv, log: string, timeout: number) {
  // Exclusive opens prevent a container-created symlink from redirecting a later host log write.
  const stdout = await open(`${log}.stdout.log`, "wx", 0o600);
  const stderr = await open(`${log}.stderr.log`, "wx", 0o600).catch(async (error) => {
    await stdout.close();
    throw error;
  });
  const started = Date.now();
  try {
    const process = Bun.spawn(args, { env, stdout: stdout.fd, stderr: stderr.fd });
    const timer = setTimeout(() => {
      process.kill();
    }, timeout);
    try {
      const code = await process.exited;
      if (Date.now() - started >= timeout)
        throw new Error(`Docker command timed out after ${timeout} ms.`);
      return code;
    } finally {
      clearTimeout(timer);
    }
  } finally {
    await Promise.all([stdout.close(), stderr.close()]);
  }
}

async function trialLocation(out: string) {
  if (!isAbsolute(out)) throw new Error("Attempt directory must be absolute.");
  const info = await lstat(out);
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new Error("Attempt directory must not be a symlink.");
  out = await realpath(out);
  const identity = canonicalPath(out);
  const project = `evals-${createHash("sha256").update(identity).digest("hex").slice(0, 24)}`;
  const base = process.platform === "win32" ? join(tmpdir(), "opencode") : tmpdir();
  await mkdir(base, { recursive: true });
  const temporary = join(await realpath(base), `substrate-trial-${project}`);
  return { out, project, temporary };
}

type TrialLocation = Awaited<ReturnType<typeof trialLocation>>;

async function prepareTemporary(location: TrialLocation, exclusive: boolean) {
  try {
    await mkdir(location.temporary, { mode: 0o700 });
  } catch (error) {
    if (exclusive || !z.object({ code: z.literal("EEXIST") }).safeParse(error).success) throw error;
  }
  const info = await lstat(location.temporary);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    canonicalPath(await realpath(location.temporary)) !== canonicalPath(location.temporary)
  )
    throw new Error("Unsafe trial temporary directory.");
  if (
    process.platform !== "win32" &&
    (info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0)
  )
    throw new Error("Trial temporary directory must be private to this user.");
  // No path or ownership decision comes from files writable by the container.
  await writeFile(join(location.temporary, "empty.env"), "", { flag: "wx" }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    },
  );
}

function dockerContext(location: TrialLocation, host: NodeJS.ProcessEnv, seed: number) {
  const { temporary, project, out } = location;
  const env: NodeJS.ProcessEnv = {};
  // Docker Desktop discovers the Compose plugin under %ProgramFiles%\Docker\cli-plugins.
  for (const name of ["PATH", "SystemRoot", "SYSTEMROOT", "ProgramFiles", "TEMP", "TMP", "COMSPEC"])
    if (host[name]) env[name] = host[name];
  Object.assign(env, {
    HOME: temporary,
    USERPROFILE: temporary,
    DOCKER_CONFIG: join(temporary, "docker"),
    EVALS_SRC: join(temporary, "src"),
    EVALS_SECRETS: join(temporary, "secrets"),
    EVALS_OUT: out,
    EVALS_SEED: String(seed),
  });
  const compose = [
    "docker",
    "compose",
    "--env-file",
    join(temporary, "empty.env"),
    "-p",
    project,
    "-f",
    join(import.meta.dirname, "compose.yaml"),
  ];
  return { env, compose };
}

async function cleanup(
  location: TrialLocation,
  dependencies: Pick<RunnerDependencies, "command" | "env">,
) {
  await prepareTemporary(location, false);
  const { env, compose } = dockerContext(location, dependencies.env, 0);
  try {
    const listing = join(location.temporary, `cleanup-${randomUUID()}`);
    const listed = await dependencies.command(
      ["docker", "ps", "-aq", "--filter", `label=com.docker.compose.project=${location.project}`],
      env,
      listing,
      30_000,
    );
    if (listed !== 0) throw new Error(`Cannot list trial containers for ${location.project}.`);
    const containers = (await readFile(`${listing}.stdout.log`, "utf8"))
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (containers.some((id) => !/^[a-f0-9]{12,64}$/.test(id)))
      throw new Error("Invalid trial container IDs.");
    if (containers.length) {
      const removed = await dependencies.command(
        ["docker", "rm", "--force", ...containers],
        env,
        `${listing}.remove`,
        60_000,
      );
      if (removed !== 0)
        throw new Error(`Cannot remove orphan trial containers for ${location.project}.`);
    }
    const code = await dependencies.command(
      [...compose, "down", "--volumes", "--remove-orphans", "--timeout", "10"],
      env,
      `${listing}.down`,
      60_000,
    );
    if (code !== 0) throw new Error(`Trial cleanup failed for ${location.project} (exit ${code}).`);
  } finally {
    await rm(location.temporary, { recursive: true, force: true });
  }
}

export function createInterruptedTrialCleanup(
  dependencies: Pick<RunnerDependencies, "command" | "env">,
) {
  return async (out: string): Promise<void> => {
    await cleanup(await trialLocation(out), dependencies);
  };
}

export function createIsolatedTrialRunner(dependencies: RunnerDependencies) {
  return async (input: IsolatedTrialInput): Promise<TrialGrade> => {
    const args = trialArguments(input);
    if (!isAbsolute(input.out)) throw new Error("Attempt directory must be absolute.");
    const info = await lstat(input.out);
    if (!info.isDirectory() || info.isSymbolicLink() || (await readdir(input.out)).length)
      throw new Error("Attempt directory must be empty and must not be a symlink.");
    const location = await trialLocation(input.out);
    const { out, temporary } = location;
    await prepareTemporary(location, true);
    const source = join(temporary, "src");
    const secrets = join(temporary, "secrets");
    const { env, compose } = dockerContext(location, dependencies.env, input.seed);
    const target = pickTargets(input.model)[0]!;
    if (target.harness === "codex") env.EVALS_IMAGE = "substrate-agent-evals:codex-0.180.0";
    env.EVALS_HARNESS = target.harness;
    env.EVALS_MODEL_ID = target.model;
    let started = false;
    try {
      await mkdir(source);
      await mkdir(secrets, { mode: 0o755 });
      await mkdir(join(temporary, "docker"));
      await dependencies.snapshot(source);
      const harness = target.harness;
      if (harness !== "claude" && harness !== "opencode" && harness !== "codex")
        throw new Error(`Unsupported eval harness: ${harness}`);
      await dependencies.credentials(harness, secrets, dependencies.env);
      started = true;
      const ready = await dependencies.command(
        [...compose, "up", "-d", "--wait", "evals-db"],
        env,
        join(out, `database.${target.label}`),
        180_000,
      );
      if (ready !== 0) throw new Error(`Trial database failed (exit ${ready}).`);
      const code = await dependencies.command(
        [...compose, "run", "--rm", "--no-deps", "evals", ...args],
        env,
        join(out, `container.${target.label}`),
        75 * 60_000,
      );
      if (code !== 0 && code !== 1) throw new Error(`Trial container failed (exit ${code}).`);
      const runs = join(out, "trial", "runs");
      if (canonicalPath(await realpath(runs)) !== canonicalPath(runs))
        throw new Error("Unsafe graded result directory.");
      const files = await readdir(runs);
      if (files.length !== 1 || !files[0]?.endsWith(".json"))
        throw new Error("Expected exactly one graded JSON result.");
      const file = join(runs, files[0]);
      if (!(await lstat(file)).isFile() || (await lstat(file)).isSymbolicLink())
        throw new Error("Unsafe graded result.");
      const grade = gradeSchema.parse(JSON.parse(await readFile(file, "utf8")));
      const model = input.amnesia ? `${input.model}-amnesia` : input.model;
      const matchesTarget =
        grade.model === model && grade.harness === target.harness && grade.modelId === target.model;
      if (grade.scenario !== input.scenario || !matchesTarget || (code === 1 && grade.success))
        throw new Error("Graded result does not match the trial.");
      return grade;
    } finally {
      if (started) await cleanup(location, dependencies);
      else await rm(temporary, { recursive: true, force: true });
    }
  };
}

export const runIsolatedTrial = createIsolatedTrialRunner({
  snapshot,
  credentials,
  command,
  env: process.env,
});

export const cleanupInterruptedTrial = createInterruptedTrialCleanup({ command, env: process.env });
