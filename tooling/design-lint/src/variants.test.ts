import { declaredVariants, variantUsage } from "./variant-usage.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "../../..");
const source = join(root, "apps/web/src");
const files = readdirSync(source, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
  .map((file) => ({
    path: relative(root, join(source, file)).replaceAll("\\", "/"),
    text: readFileSync(join(source, file), "utf8"),
  }));
const variants = declaredVariants(
  files.filter(({ path }) => path.startsWith("apps/web/src/components/ui/")),
);
const usage = variantUsage(variants, files);

void test("every variant of a components/ui primitive has a use in the renderer", () => {
  assert.ok(variants.length > 20, "the scan finds the primitives' variants");
  const unused = usage
    .filter(({ consumers, unknown }) => consumers.length === 0 && unknown.length === 0)
    .map(({ variant: { file, group, value } }) => `${file} ${group}=${value}`);
  assert.deepEqual(
    unused,
    [],
    "Delete a variant when its last use goes (apps/web/AGENTS.md). Only component-specific references count; unresolved references require review.",
  );
});

void test("report single-consumer primitive variants for review", (context) => {
  for (const { variant, consumers, unknown } of usage) {
    if (consumers.length !== 1) continue;
    context.diagnostic(
      `Warning: ${variant.file} ${variant.group}=${variant.value} has one known consumer module (${consumers[0]}); ${unknown.length} module(s) have unresolved references. Review before localizing; unknown references are not proof of use or non-use (apps/web/AGENTS.md).`,
    );
  }
});
