import type { HarnessKind, HarnessSkill } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { nativeCall } from "../native.ts";
import { readOptional, safeId, managedPath } from "../paths.ts";
import { harnessDefinitions } from "../registry.ts";
import { Effect } from "effect";
import { readdir, unlink, writeFile } from "node:fs/promises";
import { parseDocument } from "yaml";
import { z } from "zod";

export function skillDocument(text: string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!match) return undefined;
  return { frontmatter: parseDocument(match[1]), content: match[2].replace(/^\r?\n/, "") };
}

export const scanNativeSkills = Effect.fnUntraced(function* (
  directory: string,
  harness: HarnessKind,
) {
  const root = yield* managedPath(directory, harnessDefinitions[harness].skills);
  const skills: HarnessSkill[] = [];
  for (const entry of yield* nativeCall(() =>
    readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return [];
    }),
  )) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const path = yield* managedPath(
      directory,
      `${harnessDefinitions[harness].skills}/${safeId(entry.name)}/SKILL.md`,
    );
    const text = yield* nativeCall(() => readOptional(path));
    if (!text) continue;
    const document = skillDocument(text);
    if (!document)
      return yield* Effect.fail(
        new HarnessError("invalid-skill", `Skill lacks YAML frontmatter: ${entry.name}`),
      );
    const { frontmatter, content } = document;
    if (frontmatter.errors.length)
      return yield* Effect.fail(
        new HarnessError("invalid-skill", `Invalid YAML frontmatter: ${entry.name}`),
      );
    const field = (key: string) => z.string().catch("").parse(frontmatter.get(key));
    skills.push({
      id: entry.name,
      name: field("name") || entry.name,
      description: field("description"),
      content,
    });
  }
  return skills;
});

export const saveNativeSkill = Effect.fnUntraced(function* (
  directory: string,
  harness: HarnessKind,
  skill: HarnessSkill,
) {
  safeId(skill.id);
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill.id) ||
    skill.id.length > 64 ||
    skill.name !== skill.id
  )
    return yield* Effect.fail(
      new HarnessError(
        "invalid-skill-name",
        "Skill name must match its lowercase, hyphen-separated directory ID (at most 64 characters).",
      ),
    );

  const path = yield* managedPath(
    directory,
    `${harnessDefinitions[harness].skills}/${safeId(skill.id)}/SKILL.md`,
    false,
    true,
  );
  const existing = yield* nativeCall(() => readOptional(path));
  const match = existing && /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(existing);
  const frontmatter = parseDocument(match ? match[1] : "{}");
  if (frontmatter.errors.length)
    return yield* Effect.fail(
      new HarnessError("invalid-skill", "Cannot edit invalid YAML frontmatter."),
    );
  for (const [key, value] of [
    ["name", skill.name],
    ["description", skill.description],
  ]) {
    frontmatter.set(key, value);
  }
  const content = `---\n${frontmatter.toString()}---\n\n${skill.content}`;
  yield* nativeCall(() => writeFile(path, content, { mode: 0o600 }));
});

export const deleteNativeSkill = Effect.fnUntraced(function* (
  directory: string,
  harness: HarnessKind,
  id: string,
) {
  const path = yield* managedPath(
    directory,
    `${harnessDefinitions[harness].skills}/${safeId(id)}/SKILL.md`,
  );
  yield* nativeCall(() => unlink(path));
});
