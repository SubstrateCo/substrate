import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../../../../", import.meta.url));
const transpilers = {
  ts: new Bun.Transpiler({ loader: "ts" }),
  tsx: new Bun.Transpiler({ loader: "tsx" }),
};

function sourceFile(specifier: string, importer: string) {
  let target: string;
  if (specifier.startsWith("@/")) target = join(src, specifier.slice(2));
  else if (specifier.startsWith(".")) target = resolve(dirname(importer), specifier);
  else return undefined;
  return [
    target,
    `${target}.ts`,
    `${target}.tsx`,
    join(target, "index.ts"),
    join(target, "index.tsx"),
  ].find((candidate) => /\.(ts|tsx)$/.test(candidate) && existsSync(candidate));
}

test("agents startup budget: no eager Usage or chart engine; opening Usage owns that load", () => {
  const pending = [join(src, "components/agent-work/app/agents-workspace-view.tsx")];
  const visited = new Set<string>();
  const packages = new Set<string>();
  const deferred = new Set<string>();
  while (pending.length) {
    const path = pending.pop()!;
    if (visited.has(path)) continue;
    visited.add(path);
    const transpiler = path.endsWith(".tsx") ? transpilers.tsx : transpilers.ts;
    for (const dependency of transpiler.scanImports(readFileSync(path, "utf8"))) {
      const target = sourceFile(dependency.path, path);
      if (dependency.kind === "dynamic-import") {
        if (target) deferred.add(target);
      } else if (target) pending.push(target);
      else packages.add(dependency.path);
    }
  }
  const usagePage = join(src, "components/agent-work/app/usage/usage-page.tsx");
  expect(visited.has(usagePage)).toBe(false);
  expect([...packages].filter((specifier) => specifier.startsWith("@tanstack/charts"))).toEqual([]);
  expect(deferred.has(usagePage)).toBe(true);
});
