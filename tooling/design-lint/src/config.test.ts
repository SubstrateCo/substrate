import config from "../../../oxlint.config.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { after, test } from "node:test";

const root = join(import.meta.dirname, "../../..");
const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve("@effect/tsgo/package.json")), "dist/effect-tsgo.cjs");
const temporary = join(tmpdir(), "opencode");
mkdirSync(temporary, { recursive: true });
const fixtureRoot = mkdtempSync(join(temporary, "design-lint-"));
symlinkSync(
  join(root, "node_modules"),
  join(fixtureRoot, "node_modules"),
  process.platform === "win32" ? "junction" : "dir",
);
mkdirSync(join(fixtureRoot, "apps/web/src/components"), { recursive: true });
const fixtureConfig = join(fixtureRoot, ".oxlintrc.json");
writeFileSync(
  fixtureConfig,
  JSON.stringify({
    ...config,
    jsPlugins: config.jsPlugins.map((plugin) => {
      if (typeof plugin === "string") return require.resolve(plugin);
      return {
        ...plugin,
        specifier: isAbsolute(plugin.specifier) ? plugin.specifier : join(root, plugin.specifier),
      };
    }),
  }),
);
after(() => rmSync(fixtureRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

// A type-aware oxlint run costs seconds, so every fixture is written first and linted in one
// run, beside one run for the repository files. Each fixture is its own file, so its
// diagnostics are the same as in a run of its own.
const fixtures = {
  webPrimitiveCopy: fixture(
    "apps/web/src/components/ui/design-lint-copy.ts",
    `export type CopiedOption = { copiedLabel: string; copiedValue: string; copiedDisabled: boolean };\n`,
  ),
  adminPrimitiveCopy: fixture(
    "apps/admin/src/components/ui/design-lint-copy.ts",
    `export type CopiedOption = { copiedLabel: string; copiedValue: string; copiedDisabled: boolean };\n`,
  ),
  webFeatureCopy: fixture(
    "apps/web/src/design-lint-copy/options.ts",
    `export type FeatureOption = { featureLabel: string; featureValue: string; featureDisabled: boolean };\n`,
  ),
  secondWebFeatureCopy: fixture(
    "apps/web/src/design-lint-copy/other-options.ts",
    `export type FeatureOption = { featureLabel: string; featureValue: string; featureDisabled: boolean };\n`,
  ),
  adminRestyledButton: fixture(
    "apps/admin/src/design-lint-test-1/view.tsx",
    `
import { Button } from "@/components/ui/button";
export const View = () => <Button className="h-12 bg-red-500">Save</Button>;
`,
  ),
  adminNativeButton: fixture(
    "apps/admin/src/design-lint-test-2/view.tsx",
    `export const View = () => <button>Save</button>;\n`,
  ),
  adminWrappedLibrary: fixture(
    "apps/admin/src/design-lint-test-3/view.tsx",
    `import { Popover } from "radix-ui";\nexport const part = Popover;\n`,
  ),
  adminPrimitive: fixture(
    "apps/admin/src/components/ui/design-lint-test-4.tsx",
    `
import { Slot } from "radix-ui";
export const View = () => <button className="h-8">Save</button>;
export const part = Slot;
`,
  ),
  adminBrowserText: fixture(
    "apps/admin/src/design-lint-test-5/view.tsx",
    `export const View = () => <div>Plain browser text</div>;\n`,
  ),
  adminUselessFragment: fixture(
    "apps/admin/src/design-lint-test-6/view.tsx",
    `export const View = () => <><div>Content</div></>;\n`,
  ),
  restyledSharedComponents: fixture(
    "apps/web/src/design-lint-test-1/view.tsx",
    `
import { PersonAvatar } from "@/components/people/person-avatar";
import { PageSheetBody } from "@/components/layout/page-sheet";
import { Table } from "@/components/ui/table";
export const View = () => (
  <PageSheetBody className="px-2">
    <PersonAvatar name="Ada" className="size-8" />
    <Table />
  </PageSheetBody>
);
`,
  ),
  placedSharedComponents: fixture(
    "apps/web/src/design-lint-test-2/view.tsx",
    `
import { PersonAvatar } from "@/components/people/person-avatar";
import { PageSheetBody } from "@/components/layout/page-sheet";
export const View = () => (
  <PageSheetBody className="min-w-0">
    <PersonAvatar name="Ada" size="xs" className="ml-2" />
  </PageSheetBody>
);
`,
  ),
  restyledSharedBlocks: fixture(
    "apps/web/src/design-lint-test-3/view.tsx",
    `
import { Tag } from "@/components/feedback/badges/tag";
import { SettingsCard } from "@/components/layout/settings-section";
export const View = () => (
  <SettingsCard className="p-8">
    <Tag className="bg-warning/10">External</Tag>
  </SettingsCard>
);
`,
  ),
  placedSharedBlock: fixture(
    "apps/web/src/design-lint-test-4/view.tsx",
    `
import { Tag } from "@/components/feedback/badges/tag";
export const View = () => <Tag size="sm" className="ml-auto tabular-nums">3</Tag>;
`,
  ),
  rendererDialog: fixture(
    "apps/web/src/design-lint-test-5/view.tsx",
    `export const ask = () => window.confirm("Continue?");\n`,
  ),
  otherDialog: fixture(
    "design-lint-test-6/view.tsx",
    `export const ask = () => window.confirm("Continue?");\n`,
  ),
  wrappedLibraries: fixture(
    "apps/web/src/design-lint-test-7/view.tsx",
    `
import { Command } from "cmdk";
import { Popover } from "radix-ui";
import { Toaster } from "sonner";
export const parts = [Command, Popover, Toaster];
`,
  ),
  allowedLibraryParts: fixture(
    "apps/web/src/design-lint-test-8/view.tsx",
    `
import { Slot } from "radix-ui";
import type { Layout } from "react-resizable-panels";
import { toast } from "sonner";
export const parts = [Slot, toast];
export const saved: Layout = {};
`,
  ),
  iconSynonymsAndLoudClasses: fixture(
    "apps/web/src/design-lint-test-9/view.tsx",
    `
import { MoreHorizontal, Trash } from "lucide-react";
export const View = () => (
  <h2 className="text-xl font-bold tracking-tight">
    <MoreHorizontal />
    <Trash />
  </h2>
);
`,
  ),
  contractIconsAndQuietClasses: fixture(
    "apps/web/src/design-lint-test-10/view.tsx",
    `
import { Ellipsis, Trash2 } from "lucide-react";
export const icons = [Ellipsis, Trash2];
export const title = "text-xl font-medium";
`,
  ),
  relativeImports: fixture(
    "apps/web/src/components/design-lint-test-11/view.tsx",
    `
import { Tag } from "../feedback/badges/tag";
import { Button } from "../ui/button";
export const View = () => (
  <Button>
    <Tag>External</Tag>
  </Button>
);
`,
  ),
  restyledSharedBlockVariant: fixture(
    "apps/web/src/components/design-lint-test-12/view.tsx",
    `
import { PageHeader } from "@/components/layout/page-header";
export const Restyled = () => <PageHeader variant="pane" title="Notes" className="border-b-0" />;
export const Placed = () => <PageHeader variant="pane" bordered={false} title="Notes" className="mt-2" />;
`,
  ),
  directAgentAvatar: fixture(
    "apps/web/src/components/design-lint-test-13/view.tsx",
    `
import { AgentAvatarView } from "@/components/agents/agent-avatar";
export const View = ({ code }: { code: string }) => <AgentAvatarView avatar={code} />;
`,
  ),
};
const repository = {
  appTable: join(root, "apps/web/src/components/table/app-table.tsx"),
  pendingReply: join(root, "apps/web/src/components/agent-work/turns/turn-work.tsx"),
};
const [fixtureCodes, repositoryCodes] = await Promise.all([
  lint(Object.values(fixtures), fixtureRoot, ["--config", fixtureConfig]),
  lint(Object.values(repository), root, []),
]);
function codes(file: string): string[] {
  const found = fixtureCodes.get(file) ?? repositoryCodes.get(file);
  assert.ok(found, `${file} was not linted.`);
  return found;
}

void test("admin uses browser design contracts, not React Native rules", () => {
  assert.ok(codes(fixtures.adminRestyledButton).includes("shadcn(no-restyle)"));
  assert.ok(codes(fixtures.adminRestyledButton).includes("shadcn(no-raw-colors)"));
  assert.ok(codes(fixtures.adminNativeButton).includes("design(no-native-element)"));
  assert.ok(codes(fixtures.adminWrappedLibrary).includes("eslint(no-restricted-imports)"));
  assert.ok(codes(fixtures.adminUselessFragment).includes("react(jsx-no-useless-fragment)"));
  assert.deepEqual(codes(fixtures.adminBrowserText), [], "Browser text is not native raw text.");
  assert.deepEqual(
    codes(fixtures.adminPrimitive),
    [],
    "Copied primitives may wrap Radix, use native elements, and export helpers.",
  );
});

void test("copied UI primitive types are allowed but feature types still need one owner", () => {
  assert.deepEqual(codes(fixtures.webPrimitiveCopy), []);
  assert.deepEqual(codes(fixtures.adminPrimitiveCopy), []);
  const duplicates = [...codes(fixtures.webFeatureCopy), ...codes(fixtures.secondWebFeatureCopy)];
  assert.equal(
    duplicates.filter((code) => code === "deslop(no-duplicate-types)").length,
    1,
    "The primitive exception must not disable duplicate contract checks in application code.",
  );
});

void test("renderer design configuration protects shared components and raw table imports", () => {
  const invalid = codes(fixtures.restyledSharedComponents);
  assert.equal(
    invalid.filter((code) => code === "shadcn(no-restyle)").length,
    2,
    "Both shared components must be recognized outside components/ui.",
  );
  assert.ok(invalid.includes("eslint(no-restricted-imports)"), "Use AppTable instead.");
  assert.deepEqual(
    codes(fixtures.placedSharedComponents),
    [],
    "Shared sizes and caller placement remain allowed.",
  );
  assert.deepEqual(
    codes(repository.appTable),
    [],
    "AppTable can still compose raw table primitives.",
  );
});

void test("renderer design configuration protects shared blocks outside components/ui", () => {
  assert.equal(
    codes(fixtures.restyledSharedBlocks).filter((code) => code === "shadcn(no-restyle)").length,
    2,
    "Tag and SettingsCard must be recognized as shared components.",
  );
  assert.deepEqual(
    codes(fixtures.placedSharedBlock),
    [],
    "Placement and tabular digits remain allowed.",
  );
});

void test("renderer native dialogs are checked by the built-in rule", () => {
  assert.deepEqual(codes(fixtures.rendererDialog), ["eslint(no-alert)"]);
  assert.deepEqual(
    codes(fixtures.otherDialog),
    [],
    "The renderer's native-dialog restriction does not apply elsewhere.",
  );
});

void test("renderer design configuration keeps primitive libraries behind components/ui", () => {
  assert.equal(
    codes(fixtures.wrappedLibraries).filter((code) => code === "eslint(no-restricted-imports)")
      .length,
    3,
    "Libraries that a primitive wraps must come through components/ui.",
  );
  assert.deepEqual(
    codes(fixtures.allowedLibraryParts),
    [],
    "Slot, toast, and type-only panel imports remain allowed.",
  );
});

void test("renderer design configuration keeps one icon per concept and quiet classes", () => {
  const invalid = codes(fixtures.iconSynonymsAndLoudClasses);
  assert.equal(
    invalid.filter((code) => code === "eslint(no-restricted-imports)").length,
    2,
    "Icon synonyms must point to the contract's icon.",
  );
  assert.equal(
    invalid.filter((code) => code === "design(no-decorative-class)").length,
    2,
    "Heavy weight and tracking must be reported in the renderer.",
  );
  assert.deepEqual(
    codes(fixtures.contractIconsAndQuietClasses),
    [],
    "Contract icons and medium titles remain allowed.",
  );
});

void test("renderer design configuration requires alias imports so contracts apply", () => {
  assert.equal(
    codes(fixtures.relativeImports).filter((code) => code === "eslint(no-restricted-imports)")
      .length,
    2,
    "Relative imports of primitives and shared blocks must use the alias.",
  );
  assert.deepEqual(
    codes(fixtures.restyledSharedBlockVariant),
    ["shadcn(no-restyle)"],
    "A shared block's look comes from its variants; callers may only place it.",
  );
});

void test("renderer design configuration keeps the person-or-agent choice in ActorAvatar", () => {
  assert.ok(
    codes(fixtures.directAgentAvatar).includes("design(no-direct-actor-avatar)"),
    "Use ActorAvatar instead.",
  );
  assert.ok(
    !codes(repository.pendingReply).includes("design(no-direct-actor-avatar)"),
    "Views that only show agents may draw AgentAvatarView.",
  );
});

function fixture(path: string, source: string): string {
  const file = join(fixtureRoot, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
  return file;
}

/** Lints the files in one run and returns the diagnostic codes of each file, in report order. */
async function lint(
  files: string[],
  cwd: string,
  options: string[],
): Promise<Map<string, string[]>> {
  const child = spawn(process.execPath, [cli, "oxlint", "--format", "json", ...options, ...files], {
    cwd,
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const [status] = (await once(child, "close")) as [number | null];
  const result = { status, stdout, stderr };
  assert.ok(result.status === 0 || result.status === 1, result.stderr || result.stdout);
  assert.ok(result.stdout.trimStart().startsWith("{"), result.stderr || result.stdout);
  const output = JSON.parse(result.stdout) as {
    diagnostics: { code: string; filename: string }[];
    number_of_files: number;
  };
  assert.equal(output.number_of_files, files.length, "Every file must be linted.");
  const codes = new Map<string, string[]>(files.map((file) => [file, []]));
  for (const diagnostic of output.diagnostics) {
    const file = resolve(cwd, diagnostic.filename);
    const list = codes.get(file);
    assert.ok(list, `Unexpected diagnostic for ${diagnostic.filename}`);
    list.push(diagnostic.code);
  }
  return codes;
}
