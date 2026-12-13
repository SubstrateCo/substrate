import { singleUseVariants, type SourceFile } from "./variant-usage.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const variant = { file: "apps/web/src/components/ui/button.tsx", group: "size", value: "compact" };
const definition = {
  path: variant.file,
  text: `import { cva } from "class-variance-authority";
    const buttonVariants = cva("", { variants: { size: { compact: "" } } });
    export function Button(props: { size?: string }) { return <button />; }`,
};
const consumer = (text: string, path = "apps/web/src/features/example.tsx"): SourceFile => ({
  path,
  text,
});
const imported = `import { Button } from "@/components/ui/button";`;
const view = (jsx: string, extra = "") =>
  consumer(`${imported} ${extra} export const view = <>${jsx}</>;`);
const scan = (...files: SourceFile[]) => singleUseVariants([variant], [definition, ...files]);

void test("warns with the variant and sole direct consumer, including aliases and nested expressions", () => {
  const file = consumer(`import { Button as Action } from "@/components/ui/button";
    export const view = <Action size={"compact"} className={cn(styles({ active }), className)} />;`);
  assert.deepEqual(scan(file), [{ variant, consumer: file.path }]);
});

void test("counts direct JSX sites rather than files or unrelated props", () => {
  assert.deepEqual(scan(view(`<Button size="compact"/><Button size="compact"/>`)), []);
  const file = view(`<Button size="compact"/><Other size="compact"/>`);
  assert.deepEqual(scan(file), [{ variant, consumer: file.path }]);
  assert.deepEqual(scan(view(`<Other size="compact"/>`)), []);
  assert.deepEqual(
    scan(
      view(`<Button size="compact"/>`),
      consumer(
        `${imported} export const other = <Button size="compact"/>;`,
        "apps/web/src/features/second.tsx",
      ),
    ),
    [],
  );
  const unrelated = consumer(
    `import { Button } from "another-library";
    export const unrelated = <Button size="compact"/>;`,
    "apps/web/src/features/unrelated.tsx",
  );
  assert.deepEqual(scan(file, unrelated), [{ variant, consumer: file.path }]);
});

void test("unknown props and indirect references veto a warning", () => {
  for (const jsx of [
    `<Button size={size}/>`,
    `<Button size={active ? "compact" : "large"}/>`,
    `<Button {...props}/>`,
    `<Button.Icon/>`,
  ])
    assert.deepEqual(scan(view(`<Button size="compact"/>${jsx}`)), [], jsx);
  for (const extra of [
    `const Wrapped = Button;`,
    `const props = { as: Button };`,
    `export { Button };`,
    `export { Button } from "@/components/ui/button";`,
    `export * from "@/components/ui/button";`,
    `const module = import("@/components/ui/button");`,
    `import { buttonVariants } from "@/components/ui/button"; buttonVariants({size: "compact"});`,
    `import * as UI from "@/components/ui/button"; const other = <UI.Button size="compact"/>;`,
    `function Shadow(Button: unknown) { return <Button size="compact"/>; }`,
  ])
    assert.deepEqual(scan(view(`<Button size="compact"/>`, extra)), [], extra);
});

void test("barrel re-exports veto a warning even when the consumer uses another name", () => {
  const barrel = consumer(
    `export { Button as Action } from "./ui/button";`,
    "apps/web/src/components/index.ts",
  );
  const indirect = consumer(`import { Action } from "@/components";
    export const view = <Action size="compact"/>;`);
  assert.deepEqual(scan(view(`<Button size="compact"/>`), barrel, indirect), []);
});

void test("ignores markup examples, comments, and prop names inside other values", () => {
  const file = view(
    `<Button size="compact" title={'size="compact"'}/>`,
    `
    // <Button size="compact"/>
    const example = '<Button size="compact"/>';
    const props = { size: "compact" };
  `,
  );
  assert.deepEqual(scan(file), [{ variant, consumer: file.path }]);
  assert.deepEqual(scan(view(`<Button title={'size="compact"'}/>`)), []);
  assert.deepEqual(scan(consumer(`${imported} const example = '<Button size="compact"/>';`)), []);
});

void test("supports relative imports and a separate variants factory module", () => {
  const factory = {
    path: definition.path.replace(".tsx", "-variants.ts"),
    text: `
    import { cva } from "class-variance-authority";
    export const buttonVariants = cva("", { variants: { size: { compact: "" } } });
  `,
  };
  const candidate = { ...variant, file: factory.path };
  const file = consumer(`import { Button } from "../components/ui/button";
    export const view = <Button size="compact"/>;`);
  assert.deepEqual(singleUseVariants([candidate], [factory, definition, file]), [
    { variant: candidate, consumer: file.path },
  ]);
});

void test("skips ambiguous factory ownership and invalid source", () => {
  assert.deepEqual(
    singleUseVariants(
      [variant],
      [
        { ...definition, text: `${definition.text} const otherVariants = cva("");` },
        view(`<Button size="compact"/>`),
      ],
    ),
    [],
  );
  assert.deepEqual(scan(view(`<Button size="compact"/>`), consumer(`export const broken = <`)), []);
});
