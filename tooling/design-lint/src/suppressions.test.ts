import { scopedDisable } from "./suppressions.ts";
import { ruleTester } from "./test-support.ts";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

ruleTester.run("scoped-disable", scopedDisable, {
  valid: [
    "// oxlint-disable-next-line design/no-native-element -- Markdown is authored content.\nconst x = 1;",
    "// eslint-disable-line shadcn/no-restyle -- Match a measured canvas.",
    "{/* oxlint-disable-next-line design/no-native-element, shadcn/no-restyle -- Authored content. */}",
    "/* oxlint-disable-next-line\n * design/no-native-element -- Authored content.\n */",
    "// oxlint-disable-next-line react/refs",
    'const example = "oxlint-disable";',
  ],
  invalid: [
    { code: "/* eslint-disable */", errors: [{ messageId: "blanket" }] },
    { code: "// oxlint-disable-next-line -- No checks", errors: [{ messageId: "blanket" }] },
    { code: "{/* oxlint-disable-line */}", errors: [{ messageId: "blanket" }] },
    {
      code: "// oxlint-disable-next-line design/no-native-element",
      errors: [{ messageId: "scoped" }],
    },
    {
      code: "// eslint-disable-next-line react/refs, shadcn/no-restyle -- ",
      errors: [{ messageId: "scoped" }],
    },
    {
      code: "/* oxlint-disable-next-line design/no-native-element --\n *\n */",
      errors: [{ messageId: "scoped" }],
    },
    {
      code: "/* oxlint-disable shadcn/no-restyle -- A reason cannot justify a file-wide exception. */",
      errors: [{ messageId: "scoped" }],
    },
  ],
});

// RuleTester checks comments directly, without honoring disable directives. This also catches
// a blanket directive that would otherwise suppress the suppression-policy rule itself.
const root = join(import.meta.dirname, "../../..");
const rendererSources = ["web", "admin"].flatMap((app) => {
  const directory = join(root, "apps", app, "src");
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() && /\.[jt]sx?$/.test(entry.name) && entry.name !== "routeTree.gen.ts",
    )
    .map((entry) => {
      const filename = join(entry.parentPath, entry.name);
      return { filename, code: readFileSync(filename, "utf8") };
    })
    .filter(({ code }) => code.includes("-disable"));
});
ruleTester.run("renderer suppression policy", scopedDisable, {
  valid: rendererSources,
  invalid: [],
});
