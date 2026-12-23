import {
  managedInstructionsMarkers,
  packageSkillNameSchema,
} from "@substrate/contracts/harness-runtime";

import { diagnosticLog, type AcpDiagnosticLog } from "../acp/connection/diagnostics.ts";
import { HarnessError } from "../errors.ts";
import { nativeCall, type NativeLifecycleError } from "../native.ts";
import {
  managedPath,
  readOptional,
  resolveAgentDirectory,
  resolveKeeperDirectory,
} from "../paths.ts";
import { writeAtomic } from "./atomic-write.ts";
import { skillDocument } from "./native-config.ts";
import { validateTree } from "./skill-packages.ts";
import { Effect, Semaphore } from "effect";
import {
  constants,
  copyFile,
  cp,
  lstat,
  readFile,
  readdir,
  readlink,
  rename,
  symlink,
  unlink,
} from "node:fs/promises";
import { join } from "node:path";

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
export const adoptSharedLayout = Effect.fnUntraced(function* (
  folder: string,
  repairClaude = false,
) {
  const marker = yield* managedPath(folder, ".agents/shared-layout-v1");
  if ((yield* nativeCall(() => readOptional(marker))) !== undefined) return;
  const shared = yield* managedPath(folder, "AGENTS.md");
  const claude = yield* managedPath(folder, "CLAUDE.md");
  const original = yield* nativeCall(() => readOptional(shared));
  const legacy = yield* nativeCall(() => readOptional(claude));
  let oldClaude = legacy !== undefined && !isBridge(legacy) ? legacy : undefined;
  const sharedNotes = original === undefined ? "" : notes(original).trim();
  const claudeNotes = oldClaude === undefined ? "" : notes(oldClaude).trim();
  // Leave Claude-only notes for the bridge repair instead of importing them into shared rules.
  if (
    repairClaude &&
    oldClaude !== undefined &&
    (sharedNotes || /^@AGENTS\.md\r?$/m.test(oldClaude))
  )
    oldClaude = undefined;
  else if (sharedNotes && claudeNotes && sharedNotes !== claudeNotes)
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

const verifyOwner = Effect.fnUntraced(function* (
  folder: string,
  owner: ManagedAgentFolder,
  path: string,
) {
  const { accountDirectory, organizationId, agentId } = owner;
  const expected = owner.keeper
    ? yield* resolveKeeperDirectory(accountDirectory, organizationId, agentId)
    : yield* resolveAgentDirectory(accountDirectory, organizationId, agentId, undefined, false);
  if (expected !== folder) return yield* Effect.fail(new AgentFileConflict(path));
});

const quarantineClaudeEntry = Effect.fnUntraced(function* (
  folder: string,
  name: string,
  owner: ManagedAgentFolder,
  reason: string,
  log?: AcpDiagnosticLog,
) {
  const relativePath = `.claude/skills/${name}`;
  if (owner.keeper) return yield* Effect.fail(new AgentFileConflict(relativePath));
  yield* verifyOwner(folder, owner, relativePath);
  const backup = `.agents/backups/claude-skills/${crypto.randomUUID()}/${name}`;
  // Check both parents. Rename the directory entry itself, even when it is an outside junction.
  yield* Effect.gen(function* () {
    const native = yield* managedPath(folder, ".claude/skills");
    const target = yield* managedPath(folder, backup, false, true);
    yield* nativeCall(() => rename(join(native, name), target));
  }).pipe(Effect.mapError(() => new AgentFileConflict(relativePath)));
  diagnosticLog(log)("harness.agent.claude-skill-quarantined", {
    level: "warn",
    agentId: owner.agentId,
    relativePath,
    backup,
    reason,
  });
});

// Claude can create a real directory after the one-time shared layout import.
const adoptClaudeSkill = Effect.fnUntraced(function* (
  folder: string,
  name: string,
  owner: ManagedAgentFolder,
  log?: AcpDiagnosticLog,
) {
  const relativePath = `.claude/skills/${name}`;
  const conflict = new AgentFileConflict(relativePath);
  if (owner.keeper) return yield* Effect.fail(conflict);
  if (!packageSkillNameSchema.safeParse(name).success)
    return yield* quarantineClaudeEntry(folder, name, owner, "invalid-name", log);
  yield* verifyOwner(folder, owner, relativePath);
  const source = yield* managedPath(folder, relativePath);
  const shared = yield* managedPath(folder, ".agents/skills", true);
  const destination = join(shared, name);
  const existing = yield* nativeCall(() => stat(destination));
  if (existing && !existing.isDirectory()) return yield* Effect.fail(conflict);
  const check = (path: string) =>
    validateTree(path).pipe(
      Effect.catchDefect((error) =>
        error instanceof HarnessError ? Effect.succeed(undefined) : Effect.die(error),
      ),
    );
  const digest = yield* check(source);
  if (digest === undefined)
    return yield* quarantineClaudeEntry(folder, name, owner, "unsafe-skill", log);
  if (!(yield* nativeCall(() => stat(join(source, "SKILL.md"))))?.isFile())
    return yield* quarantineClaudeEntry(folder, name, owner, "missing-skill-file", log);
  const document = skillDocument(
    yield* nativeCall(() => readFile(join(source, "SKILL.md"), "utf8")),
  );
  if (!document || document.frontmatter.errors.length)
    return yield* quarantineClaudeEntry(folder, name, owner, "invalid-skill-file", log);
  const fields = { agentId: owner.agentId, relativePath };
  if (!existing) {
    yield* nativeCall(() => rename(source, destination));
    diagnosticLog(log)("harness.agent.claude-skill-adopted", { ...fields, level: "info" });
    return true;
  }
  const sharedDigest = yield* check(destination);
  if (sharedDigest === undefined) return yield* Effect.fail(conflict);
  const different = digest !== sharedDigest;
  const backup = `.agents/backups/claude-skills/${crypto.randomUUID()}/${name}`;
  const path = yield* managedPath(folder, backup, false, true);
  yield* nativeCall(() => rename(source, path));
  diagnosticLog(log)("harness.agent.claude-skill-backed-up", {
    ...fields,
    level: different ? "warn" : "info",
    backup,
    different,
  });
});

/** Native readers follow these links; managed writes always use the checked shared path. */
export const syncClaudeSkills = Effect.fnUntraced(function* (
  folder: string,
  owner?: ManagedAgentFolder,
  log?: AcpDiagnosticLog,
) {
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
    if (entry.isDirectory() && !entry.isSymbolicLink() && owner) {
      if (yield* adoptClaudeSkill(folder, entry.name, owner, log)) names.add(entry.name);
      continue;
    }
    if (!entry.isSymbolicLink() || (yield* nativeCall(() => readlink(path))) !== expected) {
      if (!owner) return yield* Effect.fail(new AgentFileConflict(`.claude/skills/${entry.name}`));
      yield* quarantineClaudeEntry(
        folder,
        entry.name,
        owner,
        entry.isSymbolicLink() ? "unexpected-link" : "unexpected-file",
        log,
      );
      continue;
    }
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

export interface ManagedAgentFolder {
  accountDirectory: string;
  organizationId: string;
  agentId: string;
  keeper?: boolean;
}

export const prepareClaudeBridge = Effect.fnUntraced(function* (
  folder: string,
  owner?: ManagedAgentFolder,
) {
  const target = yield* managedPath(folder, "CLAUDE.md");
  const previous = yield* nativeCall(() => readOptional(target));
  if (previous === undefined) return yield* writeAtomic(target, bridge);
  if (isBridge(previous)) return;
  if (!owner) return yield* Effect.fail(new AgentFileConflict("CLAUDE.md"));

  // Only the account's assigned folder may replace an existing file, never the session workspace.
  yield* verifyOwner(folder, owner, "CLAUDE.md");
  const custom = notes(previous).replace(/^[ \t]*@AGENTS\.md[ \t]*(?:\r?\n|$)/gm, "");
  const shared = yield* managedPath(folder, "AGENTS.md");
  const sharedText = yield* nativeCall(() => readOptional(shared));
  const duplicate = sharedText !== undefined && notes(sharedText).trim() === custom.trim();
  const next =
    duplicate || !custom.trim() ? bridge : bridge + (custom.startsWith("\n") ? "" : "\n") + custom;
  if (previous === next) return;
  const backup = `.agents/backups/CLAUDE.${crypto.randomUUID()}.md`;
  const path = yield* managedPath(folder, backup, false, true);
  yield* nativeCall(() => copyFile(target, path, constants.COPYFILE_EXCL));
  if ((yield* nativeCall(() => readOptional(path))) !== previous)
    return yield* Effect.fail(new AgentFileConflict("CLAUDE.md"));
  yield* writeAtomic(target, next);
  return backup;
}, layoutLock.withPermits(1));
