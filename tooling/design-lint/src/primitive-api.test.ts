import {
  comparePrimitiveApi,
  inventoryPrimitiveApi,
  manifestPath,
  readPrimitiveManifest,
} from "./primitive-api.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

const web = "apps/web/src/components/ui/button.tsx";
const admin = "apps/admin/src/components/ui/button.tsx";
const source = `
import { cva } from "class-variance-authority";
type Tone = "default" | "danger";
type Props = { tone?: Tone; inset?: boolean };
const buttonVariants = cva("", {
  variants: { size: { sm: "", lg: "" }, active: { true: "", false: "" } }
});
export function Button({ tone, inset }: Props) { return <button /> }
`;
const inventory = (text: string, path = web) => inventoryPrimitiveApi([{ path, text }]);
test("colocated tests do not consume the primitive API budget", () => {
  assert.deepEqual(
    inventoryPrimitiveApi([
      { path: web, text: source },
      { path: web.replace(".tsx", ".render.test.tsx"), text: source },
      { path: web.replace(".tsx", ".spec.tsx"), text: source },
    ]),
    inventory(source),
  );
});

function manifest(entries: string[]) {
  const groups: Record<string, string[]> = {};
  for (const entry of entries) {
    const [path, ...parts] = entry.split(" | ");
    (groups[path!] ??= []).push(parts.join(" | "));
  }
  return JSON.stringify(groups);
}

test("inventories modules, all exports, CVA axes/options, aliased props and flags independently", () => {
  const entries = inventoryPrimitiveApi([
    { path: web, text: source },
    { path: admin, text: source },
  ]);
  for (const path of [web, admin]) {
    for (const suffix of [
      "module",
      "export | Button",
      "cva | buttonVariants | size | sm",
      "cva | buttonVariants | active | false",
      "prop | Props | tone | optional | danger",
      "prop | Props | inset | optional | true",
      "prop | Props | inset | optional | false",
    ])
      assert.ok(entries.includes(`${path} | ${suffix}`), suffix);
  }
  assert.deepEqual(entries, [...new Set(entries)].sort());
});

test("rejects new APIs, including a module or export without CVA", () => {
  const approved = inventory(source);
  for (const text of [
    source.replace('sm: ""', 'sm: "", xl: ""'),
    source.replace("active: {", 'weight: { bold: "" }, active: {'),
    source.replace('"default" | "danger"', '"default" | "danger" | "muted"'),
    source.replace("inset?: boolean", "inset?: boolean; raised?: boolean"),
    `${source}\nexport const Extra = () => null`,
  ])
    assert.ok(
      comparePrimitiveApi(inventory(text), approved).some((error) =>
        error.startsWith("Unapproved"),
      ),
    );
  assert.ok(
    comparePrimitiveApi(
      [...approved, ...inventory("export const Extra = () => null", admin)],
      approved,
    ).some((error) => error.includes(`${admin} | module`)),
  );
});

test("removals require pruning approvals", () => {
  const before = inventory(source);
  const after = inventory(source.replace('sm: "", ', ""));
  assert.deepEqual(comparePrimitiveApi(after, before), [
    `Remove stale approval: ${web} | cva | buttonVariants | size | sm`,
  ]);
  assert.deepEqual(comparePrimitiveApi(after, after), []);
});

test("finds aliased and namespace CVA calls, spreads, computed keys, and const configurations", () => {
  const entries = inventory(`
    import { cva as make } from "class-variance-authority";
    import * as styles from "class-variance-authority";
    const alias = make;
    const key = "xl";
    const sizes = { sm: "", [key]: "" } as const;
    const axes = { size: sizes };
    const config = { variants: { ...axes, inset: { true: "", false: "" } } } satisfies object;
    export const buttonVariants = alias("", config);
    export const otherVariants = styles["cva"]("", { variants: { tone: { muted: "" } } });
    const member = "cva";
    export const computedVariants = styles[member]("", { variants: { tone: { loud: "" } } });
  `);
  for (const suffix of [
    "cva | buttonVariants | size | xl",
    "cva | buttonVariants | inset | true",
    "cva | otherVariants | tone | muted",
    "cva | computedVariants | tone | loud",
  ])
    assert.ok(entries.includes(`${web} | ${suffix}`));
});

test("resolves imported UI aliases and configuration without mixing web and admin", () => {
  const files = [
    {
      path: web,
      text: `
      import { cva } from "class-variance-authority";
      import { config, type Tone } from "./styles";
      export function Button(props: { tone?: Tone }) { return null; }
      const buttonVariants = cva("", config);
    `,
    },
    {
      path: "apps/web/src/components/ui/styles.ts",
      text: `
      export type Tone = "quiet" | "loud";
      export const config = { variants: { size: { sm: "" } } };
    `,
    },
    { path: admin, text: "type Tone = 'admin'; export type Props = { tone?: Tone }" },
  ];
  const entries = inventoryPrimitiveApi(files);
  assert.ok(entries.includes(`${web} | prop | Button | tone | optional | loud`));
  assert.ok(entries.includes(`${web} | cva | buttonVariants | size | sm`));
  assert.ok(!entries.some((entry) => entry.startsWith(web) && entry.endsWith(" | admin")));
});

test("captures inline arrow props, interfaces, quoted props, required flags and type widening", () => {
  const entries = inventory(`
    type Tone = "quiet";
    export interface Props { "tone"?: Tone; active: boolean }
    export const Button = (props: { size?: "sm" | "lg" }) => null;
  `);
  assert.ok(entries.includes(`${web} | prop | Props | active | required | false`));
  assert.ok(entries.includes(`${web} | prop | Button | size | optional | lg`));
  const approved = inventory("type Props = { tone?: 'quiet' }");
  for (const type of ["string", "any", "unknown", "ImportedTone"]) {
    assert.ok(
      comparePrimitiveApi(inventory(`type Props = { tone?: ${type} }`), approved).some((error) =>
        error.startsWith("Unapproved"),
      ),
    );
  }
});

test("tracks default, destructured, renamed, type and star exports", () => {
  const entries = inventory(`
    const Local = 1;
    export { Local as Renamed };
    export const { a, b: other } = value;
    export type Props = { inset?: boolean };
    export default Local;
    export * from "./other";
    export * as Namespace from "./other";
  `);
  for (const exported of [
    "Renamed",
    "a",
    "other",
    "Props",
    "default",
    "* from ./other",
    "Namespace",
  ])
    assert.ok(entries.includes(`${web} | export | ${exported}`), exported);
});

test("fails closed on parser errors, dynamic CVA configuration and cycles", () => {
  for (const text of [
    "export const =",
    'import { cva } from "class-variance-authority"; const v = cva("", getConfig());',
    'import { cva } from "class-variance-authority"; const v = cva("", {variants: {...unknown}});',
    'import { cva } from "class-variance-authority"; const v = cva("", {variants: {[dynamic]: {a:""}}});',
    'import { cva } from "class-variance-authority"; const config = config; const v = cva("", config);',
    'import { cva } from "class-variance-authority"; const axes = {...axes}; const v = cva("", {variants: axes});',
    'import * as styles from "class-variance-authority"; const v = styles[dynamic]("", {});',
    "type Tone = Tone | 'quiet'; type Props = { tone?: Tone };",
  ])
    assert.throws(() => inventory(text), { message: new RegExp(web.replaceAll("/", "\\/")) });
});

test("does not mistake unrelated cva functions for CVA", () => {
  assert.deepEqual(inventory("const cva = () => null; const styles = cva();"), [`${web} | module`]);
});

test("complex prop types have the same inventory with LF and CRLF", () => {
  const text = [
    "export type Props = {",
    "  onChange?: (",
    "    value: string,",
    "  ) => boolean;",
    "};",
  ].join("\n");
  const lf = inventory(text);
  const crlf = inventory(text.replaceAll("\n", "\r\n"));
  assert.deepEqual(crlf, lf);
  assert.deepEqual(comparePrimitiveApi(crlf, lf), []);
});

test("validates sorted unique manifests", () => {
  assert.deepEqual(readPrimitiveManifest('{"a":["a","b"]}'), ["a | a", "a | b"]);
  for (const text of [
    '{"a":["b","a"]}',
    '{"a":["a","a"]}',
    '{"b":[],"a":[]}',
    '{"a":1}',
    "[1]",
    "invalid",
  ])
    assert.throws(() => readPrimitiveManifest(text));
});

test("CLI checks current sources against local approvals from the working directory", () => {
  const directory = mkdtempSync(join(tmpdir(), "primitive-api-"));
  const cli = resolve(import.meta.dirname, "check-primitive-api.ts");
  function write(path: string, text: string) {
    const target = join(directory, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [cli, ...args], { cwd: directory, encoding: "utf8" });
  try {
    write(web, source);
    mkdirSync(join(directory, "apps/admin/src/components/ui"), { recursive: true });
    write(manifestPath, manifest(inventory(source)));
    assert.equal(run().status, 0);
    const expanded = `${source}\nexport const Extra = () => null;`;
    write(web, expanded);
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unapproved API: .*export \| Extra/);
    write(manifestPath, manifest(inventory(expanded)));
    assert.equal(run().status, 0);
    write(web, source);
    assert.match(run().stderr, /Remove stale approval: .*export \| Extra/);
    assert.equal(run("--update").status, 1);
    write(web, "export const =");
    assert.match(run().stderr, /button\.tsx:/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
