import { repositoryRoot } from "../workspace.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";

const components = join(repositoryRoot, "apps/web/src/components");
const crm = join(components, "crm");
const inside = (path: string, directory: string) =>
  path === directory || path.startsWith(directory + sep);

function importsCrm(file: string, specifier: string) {
  if (specifier.startsWith("@/")) return inside(resolve(components, "..", specifier.slice(2)), crm);
  return specifier.startsWith(".") && inside(resolve(dirname(file), specifier), crm);
}

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) return sources(file);
    return /\.tsx?$/.test(entry.name) ? [file] : [];
  });
}

void test("record UI boundaries resolve aliases and relative imports, not just import spelling", () => {
  const contact = join(components, "contacts/contact-detail.tsx");
  assert.equal(importsCrm(contact, "@/components/crm/record-editor"), true);
  assert.equal(importsCrm(contact, "../crm/record-editor"), true);
  assert.equal(importsCrm(contact, "../crm"), true);
  assert.equal(importsCrm(contact, "@/components/records/record-editor"), false);
  assert.equal(importsCrm(contact, "@/queries/crm/options"), false);
});

void test("contacts, interactions and shared record UI do not import CRM components", () => {
  const problems: string[] = [];
  for (const domain of ["contacts", "interactions", "records"])
    for (const file of sources(join(components, domain))) {
      const text = readFileSync(file, "utf8");
      // Covers static imports, re-exports, import() and require(), including type-only imports.
      for (const match of text.matchAll(
        /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["']([^"']+)["']/g,
      )) {
        if (importsCrm(file, match[1]!)) {
          const line = text.slice(0, match.index).split("\n").length;
          problems.push(`${relative(repositoryRoot, file)}:${line} imports ${match[1]}`);
        }
      }
    }
  assert.deepEqual(problems, []);
});
