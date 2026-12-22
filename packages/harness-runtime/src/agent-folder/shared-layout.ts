import { managedInstructionsMarkers } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { nativeCall, type NativeLifecycleError } from "../native.ts";
import { managedPath, readOptional } from "../paths.ts";
import { writeAtomic } from "./atomic-write.ts";
import { Effect, Semaphore } from "effect";
import { cp, lstat, readFile, readdir, readlink, rename, symlink, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";

const bridge = "@AGENTS.md\n";
const isBridge = (text: string) => /^@AGENTS\.md(?:\r?\n)?$/.test(text);
const layoutLock = Semaphore.makeUnsafe(1);
const entries = (path: string) =>
  readdir(path, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return [];
  });
const stat = (path: string) =>
  lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });

function notes(text: string) {
  const { begin, end } = managedInstructionsMarkers;
  const start = text.indexOf(begin);
  const stop = text.indexOf(end);
  return start >= 0 && stop >= start
    ? text.slice(0, start) + text.slice(stop + end.length).replace(/^\r?\n/, "")
    : text;
}

export class AgentFileConflict extends HarnessError {
  readonly relativePath: string;

  constructor(path: string) {
    super(
      "invalid-config",
      `Different agent files conflict at ${path}. Merge the custom content into AGENTS.md or .agents/skills and remove the old conflicting copy, then retry. Originals have not been overwritten.`,
    );
    this.relativePath = path;
  }
}

function managedSkill(content: Buffer) {
  const text = content.toString("utf8");
  return (
    text.startsWith("---\n") && text.split("\n---\n", 1)[0]?.includes("\nsubstrateManaged: true")
  );
}

/** Import once, before native paths become bridges. Preflight every conflict before writing. */
export const adoptSharedLayout = Effect.fnUntraced(function* (folder: string) {
  const marker = yield* managedPath(folder, ".agents/shared-layout-v1");
  if ((yield* nativeCall(() => readOptional(marker))) !== undefined) return;
  const shared = yield* managedPath(folder, "AGENTS.md");
  const claude = yield* managedPath(folder, "CLAUDE.md");
  const original = yield* nativeCall(() => readOptional(shared));
  const legacy = yield* nativeCall(() => readOptional(claude));
  const oldClaude = legacy !== undefined && !isBridge(legacy) ? legacy : undefined;
  const sharedNotes = original === undefined ? "" : notes(original).trim();
  const claudeNotes = oldClaude === undefined ? "" : notes(oldClaude).trim();
  if (sharedNotes && claudeNotes && sharedNotes !== claudeNotes)
    return yield* Effect.fail(new AgentFileConflict("AGENTS.md / CLAUDE.md"));

  const files = new Map<string, { content: Buffer; source: string }>();
  const collect = Effect.fnUntraced(function* (
    source: string,
    target: string,
  ): Effect.fn.Return<void, NativeLifecycleError | HarnessError> {
    const path = yield* managedPath(folder, source);
    for (const entry of yield* nativeCall(() => entries(path))) {
      const from = join(source, entry.name);
      const to = join(target, entry.name);
      const safe = yield* managedPath(folder, from);
      if (entry.isDirectory()) yield* collect(from, to);
      else if (entry.isFile()) {
        const content = yield* nativeCall(() => readFile(safe));
        const planned = files.get(to);
        const destination = yield* managedPath(folder, to);
        const existing =
          planned?.content ??
          (yield* nativeCall(async () =>
            (await stat(destination)) ? readFile(destination) : undefined,
          ));
        if (existing && !existing.equals(content)) {
          if (entry.name === "SKILL.md" && managedSkill(existing) && managedSkill(content))
            continue;
          return yield* Effect.fail(new AgentFileConflict(to));
        }
        if (!existing) files.set(to, { content, source: from });
      } else
        return yield* Effect.fail(
          new HarnessError(
            "unsafe-path",
            "Legacy skills must contain only regular files and directories.",
          ),
        );
    }
  });
  yield* collect(".opencode/skills", ".agents/skills");
  yield* collect(".claude/skills", ".agents/skills");
  for (const [path, file] of files) {
    const source = yield* managedPath(folder, file.source);
    const target = yield* managedPath(folder, path, false, true);
    yield* nativeCall(() => cp(source, target, { force: false, errorOnExist: true }));
  }
  if (oldClaude !== undefined) {
    const backup = yield* managedPath(folder, ".agents/legacy/CLAUDE.md", false, true);
    if ((yield* nativeCall(() => readOptional(backup))) === undefined)
      yield* writeAtomic(backup, oldClaude);
    if (original === undefined || !notes(original).trim()) {
      yield* writeAtomic(
        shared,
        oldClaude.includes(managedInstructionsMarkers.begin)
          ? oldClaude
          : `${managedInstructionsMarkers.begin}\n${managedInstructionsMarkers.end}\n${oldClaude}`,
      );
    }
    yield* writeAtomic(claude, bridge);
  }
  if (
    original?.trim() &&
    !original.includes(managedInstructionsMarkers.begin) &&
    !original.includes(managedInstructionsMarkers.end)
  ) {
    const backup = yield* managedPath(folder, ".agents/legacy/AGENTS.md", false, true);
    if ((yield* nativeCall(() => readOptional(backup))) === undefined)
      yield* writeAtomic(backup, original);
    yield* writeAtomic(
      shared,
      `${managedInstructionsMarkers.begin}\n${managedInstructionsMarkers.end}\n${original}`,
    );
  }
  for (const harness of ["claude", "opencode"]) {
    const legacySkills = yield* managedPath(folder, `.${harness}/skills`);
    if (yield* nativeCall(() => stat(legacySkills))) {
      const backup = yield* managedPath(folder, `.agents/legacy/${harness}-skills`, false, true);
      yield* nativeCall(() => rename(legacySkills, backup));
    }
  }
  const target = yield* managedPath(folder, ".agents/shared-layout-v1", false, true);
  yield* writeAtomic(target, "1\n");
}, layoutLock.withPermits(1));

/** Native readers follow these links; managed writes always use the checked shared path. */
export const syncClaudeSkills = Effect.fnUntraced(function* (folder: string) {
  const shared = yield* managedPath(folder, ".agents/skills", true);
  const native = yield* managedPath(folder, ".claude/skills", true);
  const names = new Set(
    (yield* nativeCall(() => entries(shared)))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  for (const entry of yield* nativeCall(() => entries(native))) {
    const path = join(native, entry.name);
    const expected = join(shared, entry.name);
    if (!entry.isSymbolicLink() || resolve(yield* nativeCall(() => readlink(path))) !== expected)
      return yield* Effect.fail(new AgentFileConflict(`.claude/skills/${entry.name}`));
    if (!names.has(entry.name)) yield* nativeCall(() => unlink(path));
  }
  for (const name of names) {
    const source = yield* managedPath(folder, `.agents/skills/${name}`);
    const target = join(native, name);
    if (!(yield* nativeCall(() => stat(target))))
      yield* nativeCall(() =>
        symlink(source, target, process.platform === "win32" ? "junction" : "dir"),
      );
  }
}, layoutLock.withPermits(1));

export const prepareClaudeBridge = Effect.fnUntraced(function* (folder: string) {
  const target = yield* managedPath(folder, "CLAUDE.md");
  const previous = yield* nativeCall(() => readOptional(target));
  if (previous !== undefined && !isBridge(previous))
    return yield* Effect.fail(new AgentFileConflict("CLAUDE.md"));
  if (previous === undefined) yield* writeAtomic(target, bridge);
  yield* syncClaudeSkills(folder);
});
