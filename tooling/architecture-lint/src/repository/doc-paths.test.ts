import { repositoryRoot } from "../workspace.ts";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { test } from "node:test";

const extensions = /\.(?:ts|tsx|js|mjs|cjs|json|md|sql|css|yml|yaml|toml)$/;
const topDirectories = /^(?:packages|apps|tooling)\//;

/**
 * Backticked text that names a repository file or directory, without globs or placeholders.
 * The block that `turbo` writes into `AGENTS.md` is skipped: it names files inside the
 * installed turbo package. Other marked blocks are checked like any text.
 */
function documentedPaths(markdown: string) {
  const own = markdown.replace(
    /<!-- BEGIN:turborepo-agent-rules -->[\s\S]*?<!-- END:turborepo-agent-rules -->/g,
    "",
  );
  return [...own.matchAll(/`([^`\n]+)`/g)].flatMap((match) => {
    const text = match[1]!.replace(/:\d+(?:-\d+)?$/, "");
    const path =
      text.includes("/") &&
      !/[\s*<>{}$@:]/.test(text) &&
      !text.startsWith("/") &&
      !text.startsWith(".") &&
      (extensions.test(text) || topDirectories.test(text));
    return path ? [text] : [];
  });
}

function markdownFiles(directory: string, name: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(path, name);
    return entry.name === name ? [path] : [];
  });
}

const packageDocs = ["packages", "apps"].flatMap((top) =>
  readdirSync(join(repositoryRoot, top), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(repositoryRoot, top, entry.name, "AGENTS.md"))
    .filter((path) => existsSync(path)),
);
const docs = [
  join(repositoryRoot, "AGENTS.md"),
  ...packageDocs,
  ...markdownFiles(join(repositoryRoot, ".opencode/skills"), "SKILL.md"),
];

/** Where a doc's relative paths may start: the repository, the doc's folder, or its package. */
function bases(doc: string) {
  const folder = dirname(doc);
  const list = [repositoryRoot, folder, join(folder, "src")];
  // The table design skill names database files relative to the database package source.
  if (folder.endsWith(`${sep}database-table-design`))
    list.push(join(repositoryRoot, "packages/database/src"));
  return list;
}

void test("finds file and directory paths, not globs, placeholders or specifiers", () => {
  assert.deepEqual(
    documentedPaths(
      "`core/requests/once.ts`, `packages/contracts/src/records`, `src/<feature>/`, `**/*.test.ts`, `@substrate/contracts/records`, `/api/v1/agent-work/host/*`, `features/resources`, `apps/web/src/app.tsx:12`",
    ),
    ["core/requests/once.ts", "packages/contracts/src/records", "apps/web/src/app.tsx"],
  );
  assert.deepEqual(
    documentedPaths(
      "`apps/web/src/a.ts`\n<!-- BEGIN:turborepo-agent-rules -->\nRead `docs/README.md`.\n<!-- END:turborepo-agent-rules -->\n`apps/web/src/b.ts`",
    ),
    ["apps/web/src/a.ts", "apps/web/src/b.ts"],
    "The Turborepo block is not checked; text after it is.",
  );
  assert.deepEqual(
    documentedPaths("<!-- BEGIN:team-rules -->\nRead `docs/README.md`.\n<!-- END:team-rules -->"),
    ["docs/README.md"],
    "Paths in any other marked block are still checked.",
  );
});

void test("paths in agent docs and skills exist", () => {
  assert.ok(docs.length > 1);
  const missing = docs.flatMap((doc) =>
    documentedPaths(readFileSync(doc, "utf8"))
      .filter((path) => !bases(doc).some((base) => existsSync(join(base, path))))
      .map((path) => `${relative(repositoryRoot, doc).split(sep).join("/")}: ${path}`),
  );
  assert.deepEqual(missing, []);
});
