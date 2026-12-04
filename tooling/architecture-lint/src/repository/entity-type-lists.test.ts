import { entityTypes } from "@substrate/contracts/records";

import { repositoryRoot } from "../workspace.ts";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";

/**
 * Files that still list entity types by hand. Derive new lists from `recordTypes` in
 * `packages/contracts/src/records/registry.ts` instead. Remove an entry when its file no longer
 * lists types; the test fails on stale entries, so this list can only shrink.
 */
const allowed = {
  "packages/contracts/src/agent-tools/tools/crm.ts": "CRM tool kinds; CRM per-type code.",
  "packages/database/src/features/calendar/completion/contact-name.ts":
    "Role mailbox names, not entity types.",
  "packages/database/src/features/context/access.ts": "Task and project per-type context code.",
  "packages/database/src/features/crm/activity/timeline.ts": "CRM per-type timeline code.",
  "packages/database/src/features/crm/follow-ups.ts": "CRM follow-up sources; CRM per-type code.",
  "apps/mobile/src/components/crm/interaction-rollup.tsx": "CRM per-type view.",
  "apps/mobile/src/components/crm/message-to-crm-sheet.tsx": "CRM records made from a message.",
  "apps/mobile/src/components/workspace/source-message-action.tsx":
    "CRM records made from a message.",
  "apps/mobile/src/features/records/requests.ts": "Mobile record screens, which skip tables.",
  "apps/web/src/components/context/search/workspace-search-view.tsx":
    "Workspace search tabs mix tasks and projects with messages.",
  "apps/web/src/components/context/search/workspace-search.tsx":
    "Workspace search tabs mix tasks and projects with messages.",
  "packages/database/src/features/mcp/records/search.ts":
    "Agent search output keeps task and project rows in their own shapes.",
  "apps/web/src/lib/agent-work/requests/proposal-target.ts":
    "Proposal preview kinds mix tasks and projects with people and messages.",
  "apps/web/src/lib/navigation/record-links.ts": "Per-type record navigation.",
  "apps/web/src/routes/_authenticated/_frame/_workspace/messages.tsx":
    "Message source search params; per-type navigation.",
} satisfies Record<string, string>;

/** The registry itself, and the domain files that register their types in it. */
const registryFiles = /^packages\/contracts\/src\/(?:records\/registry|\w+\/records)\.ts$/;
const skippedDirectories = new Set([
  "node_modules",
  "dist",
  "migrations",
  "e2e",
  "integration",
  "testing",
  "test-support",
]);
const skippedFiles =
  /(?:\.test\.tsx?|\.spec\.tsx?|\.d\.ts|\.gen\.ts|generated\.ts|test-support\.ts)$/;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return skippedDirectories.has(entry.name) ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !skippedFiles.test(entry.name) ? [path] : [];
  });
}

interface StringList {
  line: number;
  values: string[];
}

/**
 * Runs of string literals joined by `,` or `|`: array items, union members and argument lists.
 * Comments and template literals end a run.
 */
function stringLists(source: string): StringList[] {
  const lists: StringList[] = [];
  let list: StringList | undefined;
  let joined = false;
  let line = 1;
  const end = () => {
    if (list && list.values.length > 1) lists.push(list);
    list = undefined;
    joined = false;
  };
  for (let index = 0; index < source.length;) {
    const char = source[index]!;
    if (char === "\n") line++;
    if (/\s/.test(char)) {
      index++;
      continue;
    }
    if (source.startsWith("//", index)) {
      index = source.indexOf("\n", index);
      if (index < 0) break;
      continue;
    }
    if (source.startsWith("/*", index)) {
      const close = source.indexOf("*/", index + 2);
      line += source.slice(index, close).split("\n").length - 1;
      index = close + 2;
      continue;
    }
    if (char === '"' || char === "'") {
      let value = "";
      let cursor = index + 1;
      while (cursor < source.length && source[cursor] !== char) {
        if (source[cursor] === "\\") cursor++;
        value += source[cursor++];
      }
      if (list && joined) list.values.push(value);
      else {
        end();
        list = { line, values: [value] };
      }
      joined = false;
      index = cursor + 1;
      continue;
    }
    if ((char === "," || char === "|") && list && !joined) {
      joined = true;
      index++;
      continue;
    }
    end();
    if (char === "`") {
      let cursor = index + 1;
      while (cursor < source.length && source[cursor] !== "`") {
        if (source[cursor] === "\n") line++;
        cursor += source[cursor] === "\\" ? 2 : 1;
      }
      index = cursor + 1;
      continue;
    }
    index++;
  }
  end();
  return lists;
}

const types = new Set<string>(entityTypes);

function entityTypeLists(source: string) {
  return stringLists(source)
    .map(({ line, values }) => ({ line, types: [...new Set(values.filter((v) => types.has(v)))] }))
    .filter((list) => list.types.length > 1);
}

void test("finds entity types in arrays, unions and arguments, not in cases or comments", () => {
  const found = (source: string) => entityTypeLists(source).map((list) => list.types);
  assert.deepEqual(found(`const kinds = ["contact", "company", "deal"] as const;`), [
    ["contact", "company", "deal"],
  ]);
  assert.deepEqual(found(`type Kind =\n  | "company"\n  | "deal";`), [["company", "deal"]]);
  assert.deepEqual(found(`requireAccess(id, "edit", { type: ["task", "project"] })`), [
    ["task", "project"],
  ]);
  assert.deepEqual(found(`["task", "message", "channel"]`), []);
  assert.deepEqual(found(`case "company":\ncase "deal":`), []);
  assert.deepEqual(found(`// "company" | "deal"\n/* ["task", "project"] */`), []);
  assert.deepEqual(found("const text = `${'company'} | deal`;"), []);
});

void test("source code derives entity type lists from the record registry", () => {
  const offenders = new Set<string>();
  const problems: string[] = [];
  for (const top of ["packages", "apps"]) {
    for (const entry of readdirSync(join(repositoryRoot, top), { withFileTypes: true })) {
      const src = join(repositoryRoot, top, entry.name, "src");
      if (!entry.isDirectory() || !existsSync(src)) continue;
      for (const path of sourceFiles(src)) {
        const file = relative(repositoryRoot, path).split(sep).join("/");
        if (registryFiles.test(file)) continue;
        for (const list of entityTypeLists(readFileSync(path, "utf8"))) {
          offenders.add(file);
          if (!Object.hasOwn(allowed, file))
            problems.push(`${file}:${list.line} lists ${list.types.join(", ")}`);
        }
      }
    }
  }
  for (const file of Object.keys(allowed))
    if (!offenders.has(file))
      problems.push(`${file} lists no entity types: remove it from allowed`);
  assert.deepEqual(problems, []);
});
