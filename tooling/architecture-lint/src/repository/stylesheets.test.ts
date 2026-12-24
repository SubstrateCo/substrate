import { repositoryRoot } from "../workspace.ts";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const stylesheets = new Set(
  ["web", "admin"].flatMap((app) =>
    [
      "index",
      "typeset",
      "desktop-frame",
      "fonts",
      "theme",
      "base",
      "components",
      "utilities",
      "motion",
    ].map((name) => `apps/${app}/src/styles/${name}.css`),
  ),
);

function newStylesheets(files: string[]) {
  return files.filter(
    (file) =>
      /^apps\/(?:web|admin)\/src\//.test(file) &&
      /\.(?:css|scss|sass|less|styl|stylus|pcss|postcss)$/i.test(file) &&
      !stylesheets.has(file),
  );
}

void test("new renderer stylesheets are rejected, including modules and preprocessors", () => {
  const added = [
    "apps/web/src/styles/task.css",
    "apps/web/src/components/tasks/task.css",
    "apps/admin/src/routes/organizations.module.css",
    "apps/web/src/components/tasks/task.scss",
    "apps/admin/src/components/tasks/task.less",
    "apps/web/src/components/tasks/task.sass",
    "apps/admin/src/components/tasks/task.pcss",
    "apps/web/src/components/tasks/task.styl",
  ];
  assert.deepEqual(
    newStylesheets([
      ...stylesheets,
      ...added,
      "apps/web/src/components/tasks/task.tsx",
      "apps/desktop/src/shell/offline.css",
      "packages/example/src/styles.css",
    ]),
    added,
  );
});

function sources(directory: string): string[] {
  return readdirSync(join(repositoryRoot, directory), { withFileTypes: true }).flatMap((entry) => {
    const file = `${directory}/${entry.name}`;
    return entry.isDirectory() ? sources(file) : [file];
  });
}

void test("web and admin keep CSS in the existing shared stylesheets", () => {
  assert.deepEqual(
    newStylesheets([...sources("apps/web/src"), ...sources("apps/admin/src")]),
    [],
    "Use shared primitives and tokens, not a new stylesheet.",
  );
});
