import config from "../../../oxlint.config.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { after, test } from "node:test";

const root = join(import.meta.dirname, "../../..");
const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve("oxlint/package.json")), "bin/oxlint");
const temporary = join(tmpdir(), "opencode");
mkdirSync(temporary, { recursive: true });
const fixtureRoot = mkdtempSync(join(temporary, "design-lint-"));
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

void test("renderer design configuration protects shared components and raw table imports", () => {
  const directory = mkdtempSync(join(fixtureRoot, "apps/web/src/design-lint-test-"));
  try {
    const file = join(directory, "view.tsx");
    writeFileSync(
      file,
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
    );
    const invalid = lint(file);
    assert.equal(
      invalid.filter((code) => code === "shadcn(no-restyle)").length,
      2,
      "Both shared components must be recognized outside components/ui.",
    );
    assert.ok(invalid.includes("eslint(no-restricted-imports)"), "Use AppTable instead.");

    writeFileSync(
      file,
      `
import { PersonAvatar } from "@/components/people/person-avatar";
import { PageSheetBody } from "@/components/layout/page-sheet";
export const View = () => (
  <PageSheetBody className="min-w-0">
    <PersonAvatar name="Ada" size="xs" className="ml-2" />
  </PageSheetBody>
);
`,
    );
    assert.deepEqual(lint(file), [], "Shared sizes and caller placement remain allowed.");
    assert.deepEqual(
      lint(join(root, "apps/web/src/components/table/app-table.tsx")),
      [],
      "AppTable can still compose raw table primitives.",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

void test("renderer design configuration protects shared blocks outside components/ui", () => {
  const directory = mkdtempSync(join(fixtureRoot, "apps/web/src/design-lint-test-"));
  try {
    const file = join(directory, "view.tsx");
    writeFileSync(
      file,
      `
import { Tag } from "@/components/feedback/badges/tag";
import { SettingsCard } from "@/components/layout/settings-section";
export const View = () => (
  <SettingsCard className="p-8">
    <Tag className="bg-warning/10">External</Tag>
  </SettingsCard>
);
`,
    );
    assert.equal(
      lint(file).filter((code) => code === "shadcn(no-restyle)").length,
      2,
      "Tag and SettingsCard must be recognized as shared components.",
    );

    writeFileSync(
      file,
      `
import { Tag } from "@/components/feedback/badges/tag";
export const View = () => <Tag size="sm" className="ml-auto tabular-nums">3</Tag>;
`,
    );
    assert.deepEqual(lint(file), [], "Placement and tabular digits remain allowed.");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

void test("renderer native dialogs are checked by the built-in rule", () => {
  const directory = mkdtempSync(join(fixtureRoot, "apps/web/src/design-lint-test-"));
  const outsideRenderer = mkdtempSync(join(fixtureRoot, "design-lint-test-"));
  try {
    const source = `export const ask = () => window.confirm("Continue?");\n`;
    const rendererFile = join(directory, "view.tsx");
    const otherFile = join(outsideRenderer, "view.tsx");
    writeFileSync(rendererFile, source);
    writeFileSync(otherFile, source);
    assert.deepEqual(lint(rendererFile), ["eslint(no-alert)"]);
    assert.deepEqual(
      lint(otherFile),
      [],
      "The renderer's native-dialog restriction does not apply elsewhere.",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
    rmSync(outsideRenderer, { recursive: true, force: true });
  }
});

void test("renderer design configuration keeps primitive libraries behind components/ui", () => {
  const directory = mkdtempSync(join(fixtureRoot, "apps/web/src/design-lint-test-"));
  try {
    const file = join(directory, "view.tsx");
    writeFileSync(
      file,
      `
import { Command } from "cmdk";
import { Popover } from "radix-ui";
import { Toaster } from "sonner";
export const parts = [Command, Popover, Toaster];
`,
    );
    assert.equal(
      lint(file).filter((code) => code === "eslint(no-restricted-imports)").length,
      3,
      "Libraries that a primitive wraps must come through components/ui.",
    );

    writeFileSync(
      file,
      `
import { Slot } from "radix-ui";
import type { Layout } from "react-resizable-panels";
import { toast } from "sonner";
export const parts = [Slot, toast];
export const saved: Layout = {};
`,
    );
    assert.deepEqual(lint(file), [], "Slot, toast, and type-only panel imports remain allowed.");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

void test("renderer design configuration keeps one icon per concept and quiet classes", () => {
  const directory = mkdtempSync(join(fixtureRoot, "apps/web/src/design-lint-test-"));
  try {
    const file = join(directory, "view.tsx");
    writeFileSync(
      file,
      `
import { MoreHorizontal, Trash } from "lucide-react";
export const View = () => (
  <h2 className="text-xl font-bold tracking-tight">
    <MoreHorizontal />
    <Trash />
  </h2>
);
`,
    );
    const invalid = lint(file);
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

    writeFileSync(
      file,
      `
import { Ellipsis, Trash2 } from "lucide-react";
export const icons = [Ellipsis, Trash2];
export const title = "text-xl font-medium";
`,
    );
    assert.deepEqual(lint(file), [], "Contract icons and medium titles remain allowed.");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

void test("renderer design configuration requires alias imports so contracts apply", () => {
  const directory = mkdtempSync(join(fixtureRoot, "apps/web/src/components/design-lint-test-"));
  try {
    const file = join(directory, "view.tsx");
    writeFileSync(
      file,
      `
import { Tag } from "../feedback/badges/tag";
import { Button } from "../ui/button";
export const View = () => (
  <Button>
    <Tag>External</Tag>
  </Button>
);
`,
    );
    assert.equal(
      lint(file).filter((code) => code === "eslint(no-restricted-imports)").length,
      2,
      "Relative imports of primitives and shared blocks must use the alias.",
    );

    writeFileSync(
      file,
      `
import { PageHeader } from "@/components/layout/page-header";
export const Restyled = () => <PageHeader variant="pane" title="Notes" className="border-b-0" />;
export const Placed = () => <PageHeader variant="pane" bordered={false} title="Notes" className="mt-2" />;
`,
    );
    assert.deepEqual(
      lint(file),
      ["shadcn(no-restyle)"],
      "A shared block's look comes from its variants; callers may only place it.",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

void test("renderer design configuration keeps the person-or-agent choice in ActorAvatar", () => {
  const directory = mkdtempSync(join(fixtureRoot, "apps/web/src/components/design-lint-test-"));
  try {
    const file = join(directory, "view.tsx");
    writeFileSync(
      file,
      `
import { AgentAvatarView } from "@/components/agents/agent-avatar";
export const View = ({ code }: { code: string }) => <AgentAvatarView avatar={code} />;
`,
    );
    assert.ok(lint(file).includes("design(no-direct-actor-avatar)"), "Use ActorAvatar instead.");
    assert.ok(
      !lint(join(root, "apps/web/src/components/agent-work/turns/pending-reply.tsx")).includes(
        "design(no-direct-actor-avatar)",
      ),
      "Views that only show agents may draw AgentAvatarView.",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function lint(file: string): string[] {
  const fixture = file.startsWith(fixtureRoot);
  const result = spawnSync(
    process.execPath,
    [cli, "--format", "json", ...(fixture ? ["--config", fixtureConfig] : []), file],
    {
      cwd: fixture ? fixtureRoot : root,
      encoding: "utf8",
    },
  );
  assert.ifError(result.error);
  assert.ok(result.status === 0 || result.status === 1, result.stderr);
  const output = JSON.parse(result.stdout) as { diagnostics: { code: string }[] };
  return output.diagnostics.map((diagnostic) => diagnostic.code);
}
