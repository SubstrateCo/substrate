import {
  harnessKinds,
  harnessSkillFolders,
  managedInstructionsMarkers,
  type HarnessAgent,
} from "@substrate/contracts/harness-runtime";

import { diagnosticLog, type AcpDiagnosticLog } from "../acp/connection/diagnostics.ts";
import { HarnessError } from "../errors.ts";
import { nativeCall } from "../native.ts";
import {
  managedPath,
  readOptional,
  resolveAgentDirectory,
  resolveKeeperDirectory,
} from "../paths.ts";
import { writeAtomic } from "./atomic-write.ts";
import { Effect, Semaphore } from "effect";
import {
  constants,
  copyFile,
  cp,
  lstat,
  readlink,
  readdir,
  rename,
  rm,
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
      `Different agent files conflict at ${path}. Merge the custom content into AGENTS.md and remove the old conflicting copy, then retry. Originals have not been overwritten.`,
    );
    this.relativePath = path;
  }
}

/** Import legacy instructions once, before creating the Claude bridge. */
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
  const target = yield* managedPath(folder, ".agents/shared-layout-v1", false, true);
  yield* writeAtomic(target, "1\n");
}, layoutLock.withPermits(1));

function copySkill(source: string, target: string) {
  return cp(source, target, {
    recursive: true,
    force: false,
    async filter(from, to) {
      const input = await lstat(from);
      if (!input.isDirectory() && !input.isFile()) return false;
      const existing = await stat(to);
      return !existing || (input.isDirectory() && existing.isDirectory());
    },
  });
}

/** Keep the last selection on disk so a switch made while the desktop was offline also transfers. */
export function transferLocalSkills(folder: string, agent: HarnessAgent, log?: AcpDiagnosticLog) {
  let failed = false;
  const warn = (relativePath: string) =>
    Effect.sync(() => {
      failed = true;
      diagnosticLog(log)("harness.agent.skill-transfer-skipped", {
        level: "warn",
        agentId: agent.id,
        relativePath,
      });
    });
  const copy = Effect.fnUntraced(function* (source: string, destination: string) {
    const from = yield* managedPath(folder, source);
    const files = yield* nativeCall(() => entries(from));
    if (!files.length) return;
    const to = yield* managedPath(folder, destination, true);
    for (const { name } of files)
      yield* nativeCall(() => copySkill(join(from, name), join(to, name))).pipe(
        Effect.catch(() => warn(join(source, name))),
      );
  });
  const marker = ".agents/last-harness";
  return Effect.gen(function* () {
    const file = yield* managedPath(folder, marker, false, true);
    const saved = yield* nativeCall(() => readOptional(file));
    if (saved === agent.harness) return;
    const previous = harnessKinds.find((kind) => kind === saved);
    // Before native folders, all harnesses stored skills in Codex's .agents/skills.
    if (!previous)
      yield* convertClaudeLinks(folder, warn).pipe(
        Effect.catch(() => warn(harnessSkillFolders.claude)),
      );
    const source = harnessSkillFolders[previous ?? "codex"];
    const destination = harnessSkillFolders[agent.harness];
    if (source !== destination)
      yield* copy(source, destination).pipe(Effect.catch(() => warn(source)));
    if (!failed) yield* writeAtomic(file, agent.harness);
  }).pipe(
    layoutLock.withPermits(1),
    Effect.catch(() => warn(marker)),
  );
}

const convertClaudeLinks = Effect.fnUntraced(function* (
  folder: string,
  warn: (path: string) => Effect.Effect<void>,
) {
  const native = yield* managedPath(folder, harnessSkillFolders.claude);
  const shared = yield* managedPath(folder, harnessSkillFolders.codex);
  for (const entry of yield* nativeCall(() => entries(native))) {
    if (!entry.isSymbolicLink()) continue;
    const target = join(native, entry.name);
    const source = join(shared, entry.name);
    yield* nativeCall(async () => {
      if ((await readlink(target)) !== source || !(await stat(source))?.isDirectory()) return;
      const pending = join(native, `.transfer-${crypto.randomUUID()}`);
      try {
        await copySkill(source, pending);
        if ((await readlink(target)) !== source) return;
        await unlink(target);
        await rename(pending, target);
      } finally {
        await rm(pending, { recursive: true, force: true });
      }
    }).pipe(Effect.catch(() => warn(join(harnessSkillFolders.claude, entry.name))));
  }
});

export interface ManagedAgentFolder {
  accountDirectory: string;
  organizationId: string;
  agentId: string;
  keeper?: boolean;
}

export const prepareClaudeBridge = Effect.fnUntraced(function* (
  folder: string,
  owner?: ManagedAgentFolder,
  log?: AcpDiagnosticLog,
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
  diagnosticLog(log)("harness.agent.claude-repaired", {
    level: "info",
    agentId,
    relativePath: "CLAUDE.md",
    backup,
  });
}, layoutLock.withPermits(1));
