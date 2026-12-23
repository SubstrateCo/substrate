import {
  harnessKinds,
  managedInstructionsMarkers,
  type HarnessAgent,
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
import { harnessDefinitions } from "../registry.ts";
import { writeAtomic } from "./atomic-write.ts";
import { Effect, Semaphore } from "effect";
import {
  constants,
  copyFile,
  cp,
  lstat,
  readFile,
  readdir,
  rename,
  symlink,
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
  yield* collect(harnessDefinitions.opencode.localSkills, harnessDefinitions.opencode.skills);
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
  const legacySkills = yield* managedPath(folder, harnessDefinitions.opencode.localSkills);
  if (yield* nativeCall(() => stat(legacySkills))) {
    const backup = yield* managedPath(folder, ".agents/legacy/opencode-skills", false, true);
    yield* nativeCall(() => rename(legacySkills, backup));
  }
  const target = yield* managedPath(folder, ".agents/shared-layout-v1", false, true);
  yield* writeAtomic(target, "1\n");
}, layoutLock.withPermits(1));

/** Keep the last selection on disk so a switch made while the desktop was offline also transfers. */
export function transferLocalSkills(folder: string, agent: HarnessAgent, log?: AcpDiagnosticLog) {
  const warn = (relativePath: string) =>
    Effect.sync(() =>
      diagnosticLog(log)("harness.agent.skill-transfer-skipped", {
        level: "warn",
        agentId: agent.id,
        relativePath,
      }),
    );
  const copy = Effect.fnUntraced(function* (
    source: string,
    destination: string,
  ): Effect.fn.Return<void, NativeLifecycleError | HarnessError> {
    const path = yield* managedPath(folder, source);
    for (const entry of yield* nativeCall(() => entries(path))) {
      if (entry.isSymbolicLink()) continue;
      const from = join(source, entry.name);
      const to = join(destination, entry.name);
      yield* Effect.gen(function* () {
        if (entry.isDirectory()) {
          yield* managedPath(folder, to, true);
          yield* copy(from, to);
        } else if (entry.isFile()) {
          const input = yield* managedPath(folder, from);
          const output = yield* managedPath(folder, to, false, true);
          yield* nativeCall(() => copyFile(input, output, constants.COPYFILE_EXCL));
        }
      }).pipe(Effect.catch(() => warn(from)));
    }
  });
  const marker = ".agents/last-harness";
  return Effect.gen(function* () {
    const file = yield* managedPath(folder, marker, false, true);
    const saved = yield* nativeCall(() => readOptional(file));
    if (saved === agent.harness) return;
    const previous = harnessKinds.find((kind) => kind === saved);
    if (previous) {
      const source = harnessDefinitions[previous].localSkills;
      const destination = harnessDefinitions[agent.harness].skills;
      if (source !== destination)
        yield* copy(source, destination).pipe(Effect.catch(() => warn(source)));
    }
    yield* writeAtomic(file, agent.harness);
  }).pipe(
    layoutLock.withPermits(1),
    Effect.catch(() => warn(marker)),
  );
}

/** Only publish shared skills. Claude owns existing entries, including same-name skills. */
export function syncClaudeSkills(folder: string, agentId: string, log?: AcpDiagnosticLog) {
  const warn = (relativePath: string) =>
    Effect.sync(() =>
      diagnosticLog(log)("harness.agent.skill-link-failed", {
        level: "warn",
        agentId,
        relativePath,
      }),
    );
  return Effect.gen(function* () {
    const { skills: sharedSkills, localSkills } = harnessDefinitions.claude;
    const shared = yield* managedPath(folder, sharedSkills);
    const skills = yield* nativeCall(() => entries(shared));
    if (!skills.length) return;
    const native = yield* managedPath(folder, localSkills, true);
    for (const entry of skills) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const target = join(native, entry.name);
      yield* nativeCall(async () => {
        if (await stat(target)) return;
        await symlink(
          join(shared, entry.name),
          target,
          process.platform === "win32" ? "junction" : "dir",
        );
      }).pipe(Effect.catch(() => warn(`.claude/skills/${entry.name}`)));
    }
  }).pipe(
    layoutLock.withPermits(1),
    Effect.catch(() => warn(".claude/skills")),
  );
}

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
  const { accountDirectory, organizationId, agentId } = owner;
  const expected = owner.keeper
    ? yield* resolveKeeperDirectory(accountDirectory, organizationId, agentId)
    : yield* resolveAgentDirectory(accountDirectory, organizationId, agentId, undefined, false);
  if (expected !== folder) return yield* Effect.fail(new AgentFileConflict("CLAUDE.md"));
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
