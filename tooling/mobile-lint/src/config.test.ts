import { mobileConfig } from "./config.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve("oxlint/package.json")), "bin/oxlint");

/**
 * Lints every case at its path in one oxlint run and returns the mobile rule codes of each case.
 * Each oxlint run costs about half a second, so cases share a run. Paths must be unique in a run.
 */
function lint<Name extends string>(
  cases: Record<Name, [filename: string, input: string]>,
): Record<Name, string[]> {
  const temporary = join(tmpdir(), "opencode");
  mkdirSync(temporary, { recursive: true });
  const fixture = mkdtempSync(join(temporary, "mobile-lint-"));
  try {
    const entries = Object.entries(cases) as [Name, [string, string]][];
    const paths = entries.map(([, [filename, input]]) => {
      const file = join(fixture, filename);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, input);
      return file;
    });
    assert.equal(new Set(paths).size, paths.length, "Each run lints a path once.");
    const config = join(fixture, ".oxlintrc.json");
    writeFileSync(
      config,
      JSON.stringify({
        ...mobileConfig,
        plugins: ["react"],
        jsPlugins: [
          require.resolve("eslint-plugin-react-native"),
          {
            name: "mobile",
            specifier: join(import.meta.dirname, "index.ts"),
          },
        ],
      }),
    );
    const result = spawnSync(process.execPath, [cli, "-c", config, "--format", "json", ...paths], {
      cwd: fixture,
      encoding: "utf8",
    });
    assert.ok(result.status === 0 || result.status === 1, result.stderr);
    assert.ok(result.stdout, result.stderr);
    const output = JSON.parse(result.stdout) as {
      diagnostics: { code?: string; filename: string }[];
      number_of_files: number;
    };
    assert.equal(output.number_of_files, paths.length, "Every file must be linted.");
    const codes = paths.map((): string[] => []);
    for (const item of output.diagnostics) {
      const index = paths.indexOf(resolve(fixture, item.filename));
      assert.ok(index >= 0, `Unexpected diagnostic for ${item.filename}`);
      if (item.code?.startsWith("mobile(")) codes[index]!.push(item.code);
    }
    return Object.fromEntries(entries.map(([name], index) => [name, codes[index]!])) as Record<
      Name,
      string[]
    >;
  } finally {
    rmSync(fixture, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const screenSource = `
    import { Pressable } from "react-native";
    import { Button } from "@/components/ui/button";
    import { db } from "@substrate/database";
    export const Bad = () => <Pressable style={{ backgroundColor: "#fff" }}><Button size="icon" /></Pressable>;
  `;
const wrapperSource = `
    import { Pressable } from "react-native";
    import { db } from "@substrate/database";
    export const Surface = () => <Pressable style={{ backgroundColor: "#fff" }} />;
  `;
const themeSource = 'export const theme = { backgroundColor: "#fff" };';
const editorSource = `
    import { EditorContent } from "@tiptap/react";
    import { createRoot } from "react-dom/client";
    import { db } from "@substrate/database";
    import { BrowserWindow } from "electron";
    const element = document.createElement("div");
    export const Editor = () => <div className="text-red-500" />;
  `;

const codes = lint({
  screen: ["apps/mobile/src/components/tasks/actions.tsx", screenSource],
  metroConfig: ["apps/mobile/metro.config.ts", screenSource],
  webScreen: ["apps/web/src/components/tasks/actions.tsx", screenSource],
  mobileTest: ["apps/mobile/src/api/client.test.ts", 'import { test } from "bun:test";'],
  uiWrapper: ["apps/mobile/src/components/ui/surface.tsx", wrapperSource],
  gestureWrapper: ["apps/mobile/src/components/gestures/surface.tsx", wrapperSource],
  editorWrapper: ["apps/mobile/src/components/editor/surface.tsx", wrapperSource],
  themeAdapter: ["apps/mobile/src/lib/theme.ts", themeSource],
  nativeTheme: ["apps/mobile/src/lib/theme/native.ts", themeSource],
  navigationTheme: ["apps/mobile/src/theme/navigation.ts", themeSource],
  generatedTokens: ["apps/mobile/src/lib/tokens/generated/native.ts", themeSource],
  featureTheme: ["apps/mobile/src/lib/features/theme.ts", themeSource],
  webEditor: ["apps/mobile/src/components/editor/editor.web.tsx", editorSource],
});
// This case reuses the theme adapter's path, so it needs its own run.
const themeImports = lint({
  databaseInTheme: ["apps/mobile/src/lib/theme.ts", 'import { db } from "@substrate/database";'],
});

void test("mobile config enables native rules without restricting desktop or Expo tooling", () => {
  assert.deepEqual(codes.screen.sort(), [
    "mobile(icon-button-name)",
    "mobile(native-boundaries)",
    "mobile(no-raw-colors)",
    "mobile(use-primitives)",
  ]);
  assert.deepEqual(codes.metroConfig, []);
  assert.deepEqual(codes.webScreen, []);
  assert.deepEqual(codes.mobileTest, []);
});

void test("wrappers can compose touch targets but still cannot bypass tokens or native boundaries", () => {
  for (const wrapper of [codes.uiWrapper, codes.gestureWrapper, codes.editorWrapper]) {
    assert.deepEqual(wrapper.sort(), ["mobile(native-boundaries)", "mobile(no-raw-colors)"]);
  }
});

void test("only theme adapters can define native color literals", () => {
  assert.deepEqual(codes.themeAdapter, []);
  assert.deepEqual(codes.nativeTheme, []);
  assert.deepEqual(codes.navigationTheme, []);
  assert.deepEqual(codes.generatedTokens, []);
  assert.deepEqual(codes.featureTheme, ["mobile(no-raw-colors)"]);
  assert.deepEqual(themeImports.databaseInTheme, ["mobile(native-boundaries)"]);
});

void test("web editors may use DOM APIs but still enforce mobile runtime and token boundaries", () => {
  assert.deepEqual(codes.webEditor.sort(), [
    "mobile(native-boundaries)",
    "mobile(native-boundaries)",
    "mobile(no-raw-colors)",
  ]);
});
