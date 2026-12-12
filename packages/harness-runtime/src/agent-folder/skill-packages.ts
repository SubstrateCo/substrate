import {
  packageSkillNameSchema,
  skillPackageStateSchema,
  skillRepositorySchema,
  type HarnessKind,
  type SkillPackages,
  type SkillUpdateFrequency,
} from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { nativeCall, NativeLifecycleError } from "../native.ts";
import { managedPath, readOptional } from "../paths.ts";
import { harnessDefinitions } from "../registry.ts";
import { writeAtomic } from "./atomic-write.ts";
import { skillUpdateDue } from "./skill-updates.ts";
import { Cause, Effect, Semaphore } from "effect";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, lstat, readFile, readdir, rename, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { installSkills, listSkills, removeSkills, resolveSource } from "skills";

const {
  previewTimeoutMs,
  installTimeoutMs,
  gitProbeTimeoutMs,
  updateTimeoutMs,
  updateOutputMaxBytes,
  skillMaxEntries,
  skillMaxBytes,
} = runtimeLimits.skills;

const exec = promisify(execFile);
const defaults: SkillPackages["updates"] = {
  frequency: "daily",
  lastAttemptAt: null,
  lastSuccessAt: null,
  error: null,
};
/** Vercel owns this directory and its lock. Native agent files are copies, never links. */
function packageRoot(directory: string) {
  return managedPath(directory, ".substrate-skills", true);
}

const readState = Effect.fnUntraced(function* (root: string) {
  const path = yield* managedPath(root, "updates.json");
  const text = yield* nativeCall(() => readOptional(path));
  return yield* Effect.try({
    try: () => (text ? skillPackageStateSchema.parse(JSON.parse(text)) : { ...defaults }),
    catch: (cause) => new NativeLifecycleError({ cause }),
  });
});

/**
 * Reads and writes of updates.json, one at a time per package root. Windows fails a rename
 * onto a file that another rename or an open is using. Only this process uses the file.
 */
const stateQueues = new Map<string, { lock: Semaphore.Semaphore; users: number }>();

const queued = Effect.fnUntraced(function* <T, E>(root: string, task: Effect.Effect<T, E>) {
  const queue = stateQueues.get(root) ?? { lock: Semaphore.makeUnsafe(1), users: 0 };
  stateQueues.set(root, queue);
  queue.users++;
  return yield* queue.lock.withPermit(task).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        if (--queue.users === 0) stateQueues.delete(root);
      }),
    ),
  );
});

function changeState(
  root: string,
  change: (state: SkillPackages["updates"]) => SkillPackages["updates"],
  fallback?: SkillPackages["updates"],
) {
  return queued(
    root,
    Effect.gen(function* () {
      const current = yield* fallback
        ? readState(root).pipe(Effect.catch(() => Effect.succeed(fallback)))
        : readState(root);
      const target = yield* managedPath(root, "updates.json");
      yield* writeAtomic(target, JSON.stringify(change(current)));
    }),
  );
}

async function tracked(root: string) {
  const result = await listSkills({ cwd: root, scope: "project", agents: ["universal"] });
  return result.skills.filter((skill) => skill.source);
}

export const scanSkillPackages = Effect.fn("harness.scanSkills")(function* (directory: string) {
  const root = yield* packageRoot(directory);
  return {
    skills: (yield* nativeCall(() => tracked(root))).map((skill) => ({
      name: skill.name,
      description: skill.description,
      source: skill.source!,
    })),
    updates: yield* queued(root, readState(root)),
  };
});

export const previewSkillSource = Effect.fn("harness.previewSkill")(function* (
  directory: string,
  input: string,
) {
  const source = skillRepositorySchema.parse(input);
  const cwd = yield* packageRoot(directory);
  const resolved = yield* Effect.acquireRelease(
    nativeCall(() =>
      resolveSource(`https://github.com/${source}`, {
        cwd,
        signal: AbortSignal.timeout(previewTimeoutMs),
      }),
    ),
    (resolved) => Effect.promise(() => resolved.dispose()),
  );
  return {
    source,
    skills: resolved.skills
      .filter(
        (skill) =>
          packageSkillNameSchema.safeParse(skill.name).success && !skill.duplicates?.length,
      )
      .map(({ name, description }) => ({ name, description })),
  };
}, Effect.scoped);

/** Validate after updates too: the CLI's update path has no symlinks:'reject' option. */
const validateTree = Effect.fnUntraced(function* (root: string) {
  let count = 0;
  let bytes = 0;
  const digest = createHash("sha256");
  const walk = Effect.fnUntraced(function* (
    path: string,
  ): Effect.fn.Return<void, NativeLifecycleError> {
    const entries = (yield* nativeCall(() => readdir(path, { withFileTypes: true }))).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const reserved =
        /[. ]$/.test(entry.name) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(entry.name);
      // Reject Windows-reserved and control characters in upstream paths.
      const invalid = !/^[^<>:"|?*\p{Cc}]+$/u.test(entry.name);
      if (entry.isSymbolicLink() || invalid || reserved)
        throw new HarnessError("invalid-skill", "Skill contains an unsafe file.");
      const file = join(path, entry.name);
      if (++count > skillMaxEntries)
        throw new HarnessError("invalid-skill", "Skill has too many files.");
      if (entry.isDirectory()) yield* walk(file);
      else if (entry.isFile()) {
        bytes += (yield* nativeCall(() => lstat(file))).size;
        if (bytes > skillMaxBytes) throw new HarnessError("invalid-skill", "Skill is too large.");
        digest
          .update(relative(root, file).replaceAll("\\", "/"))
          .update("\0")
          .update(yield* nativeCall(() => readFile(file)))
          .update("\0");
      } else throw new HarnessError("invalid-skill", "Skill contains an unsupported file.");
    }
  });
  yield* walk(root);
  return digest.digest("hex");
});

const activate = Effect.fn("harness.activateSkill")(function* (
  directory: string,
  harness: HarnessKind,
  root: string,
  name: string,
) {
  packageSkillNameSchema.parse(name);
  const source = yield* managedPath(root, `.agents/skills/${name}`);
  yield* validateTree(source);
  const base = yield* managedPath(directory, harnessDefinitions[harness].skills, true);
  const target = yield* managedPath(base, name);
  const pending = yield* managedPath(root, `pending-${name}`);
  const backup = yield* managedPath(root, `previous-${name}`);
  yield* nativeCall(() => rm(pending, { recursive: true, force: true }));
  yield* nativeCall(() => cp(source, pending, { recursive: true, dereference: false }));
  yield* nativeCall(() => rm(backup, { recursive: true, force: true }));
  const exists = yield* nativeCall(() =>
    lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    }),
  );
  yield* Effect.uninterruptible(
    Effect.gen(function* () {
      if (exists) yield* nativeCall(() => rename(target, backup));
      yield* nativeCall(() => rename(pending, target)).pipe(
        Effect.onError(() => (exists ? Effect.promise(() => rename(backup, target)) : Effect.void)),
      );
    }),
  );
});

export const installSkillPackage = Effect.fn("harness.installSkill")(function* (
  directory: string,
  harness: HarnessKind,
  source: string,
  name: string,
) {
  skillRepositorySchema.parse(source);
  packageSkillNameSchema.parse(name);
  const target = yield* managedPath(directory, `${harnessDefinitions[harness].skills}/${name}`);
  if (
    yield* nativeCall(() =>
      lstat(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      }),
    )
  )
    throw new HarnessError("invalid-skill", "A skill with this name is already installed.");
  const root = yield* packageRoot(directory);
  const result = yield* nativeCall(() =>
    installSkills(`https://github.com/${source}`, {
      cwd: root,
      skills: [name],
      agents: ["universal"],
      scope: "project",
      mode: "copy",
      telemetry: false,
      duplicates: "error",
      symlinks: "reject",
      signal: AbortSignal.timeout(installTimeoutMs),
    }),
  );
  if (result.failed.length || result.installed.length !== 1)
    throw new HarnessError("invalid-skill", "Could not install this skill.");
  yield* activate(directory, harness, root, name);
});

export const removeSkillPackage = Effect.fn("harness.removeSkill")(function* (
  directory: string,
  harness: HarnessKind,
  name: string,
) {
  packageSkillNameSchema.parse(name);
  const root = yield* packageRoot(directory);
  if (!(yield* nativeCall(() => tracked(root))).some((skill) => skill.name === name))
    throw new HarnessError("invalid-skill", "This is not a catalog skill.");
  const result = yield* nativeCall(() =>
    removeSkills([name], {
      // Remove every target in this isolated package directory. Universal readers share one copy.
      cwd: root,
      scope: "project",
      telemetry: false,
    }),
  );
  if (result.failed.length) throw new HarnessError("invalid-skill", "Could not remove this skill.");
  const target = yield* managedPath(directory, `${harnessDefinitions[harness].skills}/${name}`);
  yield* nativeCall(() =>
    rm(target, {
      recursive: true,
      force: true,
    }),
  );
});

export const setSkillUpdateFrequency = Effect.fnUntraced(function* (
  directory: string,
  frequency: SkillUpdateFrequency,
) {
  const root = yield* packageRoot(directory);
  yield* changeState(root, (state) => ({ ...state, frequency }));
});

const runSkillsUpdate = Effect.fn("harness.runSkillsUpdate")(function* (root: string) {
  yield* nativeCall((signal) =>
    exec("git", ["--version"], { signal, timeout: gitProbeTimeoutMs, windowsHide: true }),
  ).pipe(
    Effect.mapError(
      () =>
        new HarnessError(
          "binary-not-found",
          "Skill updates need Git on this desktop. Install Git, then try again.",
        ),
    ),
  );
  // Ship the package and run its public CLI with our Node runtime; no npx or system Node.
  const cli = fileURLToPath(import.meta.resolve("skills/bin/cli.mjs"));
  yield* nativeCall((signal) =>
    exec(process.execPath, [cli, "update", "--project", "--yes"], {
      signal,
      cwd: root,
      timeout: updateTimeoutMs,
      maxBuffer: updateOutputMaxBytes,
      windowsHide: true,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        DISABLE_TELEMETRY: "1",
        DO_NOT_TRACK: "1",
        // Codex is a universal target (.agents/skills); override ambient agent detection.
        AI_AGENT: "codex",
        CI: "1",
      },
    }),
  );
});

export const updateSkillPackages = Effect.fn("harness.updateSkills")(function* (
  directory: string,
  harness: HarnessKind,
  scheduled: boolean,
  now = Date.now(),
  runUpdate?: (root: string) => Promise<void>,
) {
  const root = yield* packageRoot(directory);
  const state = yield* queued(root, readState(root));
  if (scheduled && !skillUpdateDue(state, now)) return;
  const skills = yield* nativeCall(() => tracked(root));
  if (!skills.length) return;
  yield* changeState(root, (current) => ({ ...current, lastAttemptAt: now, error: null }));
  yield* Effect.gen(function* () {
    for (const skill of skills) {
      const name = packageSkillNameSchema.parse(skill.name);
      const native = yield* managedPath(directory, `${harnessDefinitions[harness].skills}/${name}`);
      const original = yield* managedPath(root, `.agents/skills/${name}`);
      if (
        yield* nativeCall(() =>
          lstat(native).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") throw error;
            return undefined;
          }),
        )
      ) {
        if ((yield* validateTree(native)) !== (yield* validateTree(original)))
          return yield* Effect.fail(
            new HarnessError(
              "invalid-skill",
              "A catalog skill has local edits. Restore its files before updating.",
            ),
          );
      }
    }
    yield* runUpdate ? nativeCall(() => runUpdate(root)) : runSkillsUpdate(root);
    for (const skill of yield* nativeCall(() => tracked(root)))
      yield* activate(directory, harness, root, skill.name);
    yield* changeState(root, (current) => ({
      ...current,
      lastAttemptAt: now,
      lastSuccessAt: now,
      error: null,
    }));
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.gen(function* () {
        const failure = Cause.squash(cause);
        const error = failure instanceof NativeLifecycleError ? failure.cause : failure;
        yield* changeState(
          root,
          (current) => ({
            ...current,
            lastAttemptAt: now,
            error:
              error instanceof HarnessError
                ? error.message
                : "Could not update skills. Check your connection and try again.",
          }),
          state,
        );
        return yield* Effect.fail(
          new HarnessError("process-exit", "Could not update catalog skills."),
        );
      }),
    ),
  );
});
