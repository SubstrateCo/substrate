import config from "../../../oxlint.config.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  adminMissingPrimitive: fixture(
    "apps/admin/src/design-lint-missing/view.tsx",
    `export const View = () => <input type="checkbox" />;\n`,
  ),
  webNativeButton: fixture(
    "apps/web/src/design-lint-native/view.tsx",
    `export const View = () => <button>Save</button>;\n`,
  ),
  webPrimitive: fixture(
    "apps/web/src/components/ui/design-lint-native.tsx",
    `export const View = () => <button>Save</button>;\n`,
  ),
  otherNativeButton: fixture(
    "design-lint-native/view.tsx",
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
import { PageSheetBody } from "@/components/layout/sheet/page-sheet";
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
import { PageSheetBody } from "@/components/layout/sheet/page-sheet";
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
  inlineStyle: fixture(
    "apps/web/src/design-lint-inline/view.tsx",
    `export const View = () => <div style={{ padding: 12 }} />;\n`,
  ),
  runtimeVariables: fixture(
    "apps/web/src/design-lint-runtime/view.tsx",
    `export const View = ({ width }: { width: number }) => <div className="w-(--measured-width)" style={{ "--measured-width": width }} />;\n`,
  ),
  rawColorVariable: fixture(
    "apps/web/src/design-lint-color-variable/view.tsx",
    `export const View = () => <div style={{ "--surface": "#ff0000" }} />;\n`,
  ),
  descendantRestyle: fixture(
    "apps/web/src/design-lint-descendant/view.tsx",
    `export const View = () => <div className="[&_button]:h-6" />;\n`,
  ),
  adhocControl: fixture(
    "apps/admin/src/design-lint-control/view.tsx",
    `import { Pressable } from "@/components/ui/pressable";\nexport const View = () => <Pressable className="h-8 border px-3 py-1">Save</Pressable>;\n`,
  ),
  adhocRowActions: fixture(
    "apps/web/src/design-lint-row-actions/view.tsx",
    `export const View = () => <div className="opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100"><span>Actions</span></div>;\n`,
  ),
  primitiveImplementation: fixture(
    "apps/admin/src/components/ui/design-lint-contracts.tsx",
    `import { Pressable } from "@/components/ui/pressable";\nexport const View = () => <div className="[&_button]:h-6 opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100" style={{ padding: 12 }}><Pressable className="h-8 border px-3 py-1">Save</Pressable></div>;\n`,
  ),
  itemButtonOrganization: fixture(
    "apps/web/src/design-lint-item-button/organization.tsx",
    `import { ItemButton } from "@/components/layout/item-button";\nexport const View = () => <ItemButton className="flex-nowrap font-medium">Acme</ItemButton>;\n`,
  ),
  itemButtonRecolored: fixture(
    "apps/web/src/design-lint-item-button/recolored.tsx",
    `import { ItemButton } from "@/components/layout/item-button";\nexport const View = () => <ItemButton className="hover:bg-muted disabled:text-muted-foreground">Acme</ItemButton>;\n`,
  ),
  itemButtonSubstitute: fixture(
    "apps/web/src/components/layout/design-lint-item-button.tsx",
    `import { Item } from "@/components/ui/item";\nexport const View = () => <Item asChild><button className="hover:bg-muted">Acme</button></Item>;\n`,
  ),
  itemButtonImplementation: fixture(
    "apps/web/src/components/layout/item-button.tsx",
    `import { Item } from "@/components/ui/item";\nexport const View = () => <Item asChild><button className="hover:bg-muted">Acme</button></Item>;\n`,
  ),
  textareaLayout: fixture(
    "apps/web/src/design-lint-textarea-layout/view.tsx",
    `import { Textarea } from "@/components/ui/textarea";\nexport const View = () => <Textarea className="min-h-24 max-h-128 max-md:max-h-40" />;\n`,
  ),
  sidebarSurface: fixture(
    "apps/web/src/design-lint-sidebar-surface/view.tsx",
    `import { PageSidebar } from "@/components/layout/page-layout";\nexport const View = () => <PageSidebar aria-label="Conversations" mobileSurface="surface" />;\n`,
  ),
  sidebarRecolored: fixture(
    "apps/web/src/design-lint-sidebar-recolored/view.tsx",
    `import { PageSidebar } from "@/components/layout/page-layout";\nexport const View = () => <PageSidebar aria-label="Conversations" className="max-md:bg-surface" />;\n`,
  ),
  unusedSuppression: fixture(
    "apps/web/src/design-lint-unused-suppression/view.tsx",
    `// oxlint-disable-next-line design/no-native-element -- This stale exception must fail lint.\nexport const View = () => <div />;\n`,
  ),
};
const sharedImports = {
  IconAction: "feedback/actions/icon-action",
  PendingButton: "feedback/actions/pending-button",
  RowActions: "layout/actions/row-actions",
  ItemButton: "layout/item-button",
  PageContent: "layout/page-layout/page-content",
  PageToolbar: "layout/page-layout/page-body",
  SettingsRow: "layout/settings-section",
  CollectionToolbar: "layout/page-layout/collection-toolbar",
};
const sharedFixtures = Object.entries(sharedImports).map(([component, path]) => ({
  component,
  restyled: fixture(
    `apps/web/src/design-lint-shared-${component}/restyled.tsx`,
    `import { ${component} } from "@/components/${path}";\nexport const View = () => <${component} className="p-8" />;\n`,
  ),
  placed: fixture(
    `apps/web/src/design-lint-shared-${component}/placed.tsx`,
    `import { ${component} } from "@/components/${path}";\nexport const View = () => <${component} className="mt-2" />;\n`,
  ),
  relative: fixture(
    `apps/web/src/components/design-lint-shared-${component}/relative.tsx`,
    `import { ${component} } from "../${path}";\nexport const View = () => <${component} />;\n`,
  ),
}));
const barrelFixture = fixture(
  "apps/web/src/design-lint-barrel/view.tsx",
  `import { PageContent, PageToolbar, CollectionToolbar } from "@/components/layout/page-layout";\nexport const View = () => <PageContent className="p-8"><PageToolbar className="gap-8"><CollectionToolbar className="p-8" /></PageToolbar></PageContent>;\n`,
);
const sizingFixtures = [
  ["Button", "ui/button"],
  ["IconAction", "feedback/actions/icon-action"],
  ["PendingButton", "feedback/actions/pending-button"],
  ["Input", "ui/input"],
  ["Textarea", "ui/textarea"],
  ["SelectTrigger", "ui/select"],
  ["Checkbox", "ui/checkbox"],
  ["DropdownMenuItem", "ui/dropdown-menu"],
].flatMap(([component, path]) =>
  (component === "Textarea" ? ["size-8", "h-12"] : ["size-8", "h-12", "min-h-12", "max-h-12"]).map(
    (className) => ({
      component,
      className,
      file: fixture(
        `apps/web/src/design-lint-size-${component}/${className}.tsx`,
        `import { ${component} } from "@/components/${path}";\nexport const View = () => <${component} className="${className}" />;\n`,
      ),
    }),
  ),
);
const repository = {
  appTable: join(root, "apps/web/src/components/table/app-table.tsx"),
  itemButton: join(root, "apps/web/src/components/layout/item-button.tsx"),
  pendingReply: join(root, "apps/web/src/components/agent-work/turns/turn-work.tsx"),
};
const [fixtureCodes, repositoryCodes] = await Promise.all([
  lint(
    [
      ...Object.values(fixtures),
      ...sharedFixtures.flatMap(({ restyled, placed, relative }) => [restyled, placed, relative]),
      barrelFixture,
      ...sizingFixtures.map(({ file }) => file),
    ],
    fixtureRoot,
    ["--config", fixtureConfig],
  ),
  lint(Object.values(repository), root, []),
]);
function codes(file: string): string[] {
  const found = fixtureCodes.get(file) ?? repositoryCodes.get(file);
  assert.ok(found, `${file} was not linted.`);
  return found.map(({ code }) => code);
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

void test("native element diagnostics give app-specific guidance and stay scoped to renderers", () => {
  const admin = fixtureCodes
    .get(fixtures.adminNativeButton)!
    .find(({ code }) => code === "design(no-native-element)");
  assert.equal(admin?.severity, "error");
  assert.ok(admin?.message.includes('Use <Button> from "@/components/ui/button"'));
  assert.ok(!admin?.message.includes("Pressable"), "Admin has no Pressable primitive.");
  const missing = fixtureCodes
    .get(fixtures.adminMissingPrimitive)!
    .find(({ code }) => code === "design(no-native-element)");
  assert.equal(missing?.severity, "error");
  assert.ok(missing?.message.includes('Use <Checkbox> from "@/components/ui/checkbox"'));
  assert.ok(
    missing?.message.includes("compose existing primitives or get approval to add it"),
    "Unavailable replacements need a composition or approval path.",
  );
  assert.ok(missing?.message.includes("Do not import primitives from another app."));
  const web = fixtureCodes
    .get(fixtures.webNativeButton)!
    .find(({ code }) => code === "design(no-native-element)");
  assert.equal(web?.severity, "error");
  assert.ok(web?.message.includes('Pressable> from "@/components/ui/pressable"'));
  assert.deepEqual(codes(fixtures.webPrimitive), []);
  assert.deepEqual(codes(fixtures.otherNativeButton), []);
});

void test("shared component registrations match existing renderer modules", () => {
  const modules = readdirSync(join(root, "apps/web/src/components"), {
    recursive: true,
    encoding: "utf8",
  })
    .filter((file) => /\.tsx?$/.test(file))
    .flatMap((file) => {
      const path = `@/components/${file.replaceAll("\\", "/").replace(/\.tsx?$/, "")}`;
      return [path, path.replace(/\/index$/, "")];
    });
  for (const pattern of config.settings.shadcn.componentImports) {
    assert.ok(
      modules.some((path) => new RegExp(pattern).test(path)),
      `Shared component registration matches no renderer module: ${pattern}`,
    );
  }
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

void test("shared controls and layout parts enforce contracts through direct and barrel imports", () => {
  for (const { component, restyled, placed, relative } of sharedFixtures) {
    assert.ok(codes(restyled).includes("shadcn(no-restyle)"), `${component} owns its spacing.`);
    assert.ok(!codes(placed).includes("shadcn(no-restyle)"), `${component} allows placement.`);
    assert.ok(
      codes(relative).includes("eslint(no-restricted-imports)"),
      `${component} cannot bypass recognition with a relative import.`,
    );
  }
  assert.equal(
    codes(barrelFixture).filter((code) => code === "shadcn(no-restyle)").length,
    3,
    "Page layout barrel exports must not bypass shared component contracts.",
  );
});

void test("control sizes cannot be overridden with size or height constraints", () => {
  for (const { component, className, file } of sizingFixtures) {
    assert.ok(
      codes(file).includes("shadcn(no-restyle)"),
      `${component} must reject ${className}; use its size prop instead.`,
    );
  }
  assert.deepEqual(
    codes(fixtures.textareaLayout),
    [],
    "Multiline fields may constrain their content height without resizing single-line controls.",
  );
});

void test("PageSidebar owns its mobile surface instead of caller recoloring", () => {
  assert.deepEqual(codes(fixtures.sidebarSurface), []);
  assert.ok(codes(fixtures.sidebarRecolored).includes("shadcn(no-restyle)"));
});

void test("ItemButton owns control states while organization selection can set layout and weight", () => {
  assert.deepEqual(
    codes(repository.itemButton),
    [],
    "ItemButton must compose UI primitives without a native-control exemption.",
  );
  assert.deepEqual(codes(fixtures.itemButtonOrganization), []);
  assert.equal(
    codes(fixtures.itemButtonRecolored).filter((code) => code === "shadcn(no-restyle)").length,
    2,
    "Hover and disabled recoloring must still be rejected.",
  );
  assert.ok(codes(fixtures.itemButtonSubstitute).includes("design(no-adhoc-control)"));
  assert.ok(
    !codes(fixtures.itemButtonImplementation).includes("design(no-adhoc-control)"),
    "Only the shared ItemButton implementation may build its button states.",
  );
});

void test("unused renderer suppressions produce an error diagnostic", () => {
  assert.ok(
    fixtureCodes
      .get(fixtures.unusedSuppression)
      ?.some(
        ({ message, severity }) =>
          message.startsWith("Unused oxlint-disable directive") && severity === "error",
      ),
  );
});

void test("inline styles are errors but measured CSS variables remain allowed", () => {
  assert.ok(
    fixtureCodes
      .get(fixtures.inlineStyle)
      ?.some(({ code, severity }) => code === "shadcn(no-inline-styles)" && severity === "error"),
  );
  assert.deepEqual(codes(fixtures.runtimeVariables), []);
  assert.ok(codes(fixtures.rawColorVariable).includes("shadcn(no-inline-styles)"));
});

void test("renderer rules reject control substitutes and descendant overrides outside UI implementations", () => {
  for (const [file, rule, severity] of [
    [fixtures.descendantRestyle, "design(no-descendant-restyle)", "error"],
    [fixtures.adhocControl, "design(no-adhoc-control)", "error"],
    [fixtures.adhocRowActions, "design(no-adhoc-row-actions)", "warning"],
  ] as const) {
    assert.ok(
      fixtureCodes
        .get(file)
        ?.some((diagnostic) => diagnostic.code === rule && diagnostic.severity === severity),
      `${rule} must run with ${severity} severity in the renderer.`,
    );
  }
  for (const code of codes(fixtures.primitiveImplementation)) {
    assert.ok(
      ![
        "design(no-descendant-restyle)",
        "design(no-adhoc-control)",
        "design(no-adhoc-row-actions)",
        "shadcn(no-inline-styles)",
      ].includes(code),
      `UI implementations must be free to implement primitives: ${code}`,
    );
  }
});

function fixture(path: string, source: string): string {
  const file = join(fixtureRoot, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
  return file;
}

type Diagnostic = { code: string; filename: string; severity: string; message: string };

/** Lints the files in one run and returns each file's diagnostics in report order. */
async function lint(
  files: string[],
  cwd: string,
  options: string[],
): Promise<Map<string, Diagnostic[]>> {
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
    diagnostics: Diagnostic[];
    number_of_files: number;
  };
  assert.equal(output.number_of_files, files.length, "Every file must be linted.");
  const codes = new Map<string, Diagnostic[]>(files.map((file) => [file, []]));
  for (const diagnostic of output.diagnostics) {
    const file = resolve(cwd, diagnostic.filename);
    const list = codes.get(file);
    assert.ok(list, `Unexpected diagnostic for ${diagnostic.filename}`);
    list.push(diagnostic);
  }
  return codes;
}
