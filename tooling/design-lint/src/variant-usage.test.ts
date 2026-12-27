import {
  declaredVariants,
  singleUseVariants,
  variantUsage,
  type SourceFile,
} from "./variant-usage.ts";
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
const scan = (...files: SourceFile[]) => variantUsage([variant], [definition, ...files])[0]!;
const warning = (file: SourceFile, unknown: string[] = []) => [
  { variant, consumer: file.path, unknown },
];

void test("counts independent modules, not repeated JSX sites or unrelated props", () => {
  const file = view(`<Button size="compact"/><Button size="compact"/><Other size="compact"/>`);
  assert.deepEqual(singleUseVariants([variant], [definition, file]), warning(file));
  const second = consumer(
    `${imported} export const other = <Button size="compact"/>;`,
    "apps/web/src/features/second.tsx",
  );
  assert.deepEqual(scan(file, second).consumers, [file.path, second.path]);
  assert.deepEqual(singleUseVariants([variant], [definition, file, second]), []);
  assert.deepEqual(scan(view(`<Other size="compact"/>`)), { variant, consumers: [], unknown: [] });
  assert.deepEqual(
    scan(
      consumer(`import { Button } from "another-library"; const view = <Button size="compact"/>;`),
    ),
    {
      variant,
      consumers: [],
      unknown: [],
    },
  );
});

void test("Separator orientation does not prove ButtonGroup orientation is used", () => {
  const group = {
    file: "apps/web/src/components/ui/button-group.tsx",
    group: "orientation",
    value: "vertical",
  };
  const source = {
    path: group.file,
    text: `import { cva } from "class-variance-authority";
    const buttonGroupVariants = cva("", { variants: { orientation: { horizontal: "", vertical: "" } } });`,
  };
  const file =
    consumer(`import { ButtonGroup, ButtonGroupSeparator } from "@/components/ui/button-group";
    import { Separator } from "@/components/ui/separator";
    const view = <><ButtonGroup/><ButtonGroupSeparator orientation="vertical"/><Separator orientation="vertical"/></>;`);
  assert.deepEqual(variantUsage([group], [source, file]), [
    { variant: group, consumers: [], unknown: [] },
  ]);
});

void test("finds the component that accepts a factory's props, including aliased props types", () => {
  const source = {
    ...definition,
    text: `import { cva, type VariantProps } from "class-variance-authority";
      const buttonVariants = cva("", { variants: { size: { compact: "" } } });
      type Style = Required<VariantProps<typeof buttonVariants>>;
      function ButtonContent(props: Style) { return <button/>; }
      function Button(props: object) { return <div/>; }`,
  };
  const file = consumer(`import { ButtonContent } from "@/components/ui/button";
    const view = <ButtonContent size="compact"/>;`);
  assert.deepEqual(variantUsage([variant], [source, file]), [
    { variant, consumers: [file.path], unknown: [] },
  ]);
  assert.deepEqual(variantUsage([variant], [source, view(`<Button size="compact"/>`)]), [
    { variant, consumers: [], unknown: [] },
  ]);
});

void test("shadowed imports and unsupported component members are unknown", () => {
  for (const text of [
    `${imported} function Shadow(Button: unknown) { return <Button size="compact"/>; }`,
    `${imported} const view = <Button.Icon size="compact"/>;`,
  ]) {
    const file = consumer(text);
    assert.deepEqual(scan(file), { variant, consumers: [], unknown: [file.path] });
  }
});

void test("aliases, wrappers, namespace imports, and ternaries retain known values", () => {
  for (const text of [
    `import { Button as Action } from "@/components/ui/button"; const view = <Action size={"compact"}/>;`,
    `${imported} export function Wrapper(props: object) { return <Button {...props} size="compact"/>; }`,
    `${imported} const Wrapped = Button; const view = <Wrapped size="compact"/>;`,
    `import * as UI from "@/components/ui/button"; const view = <UI.Button size="compact"/>;`,
    `${imported} const view = <Button size={active ? "compact" : "large"}/>;`,
  ])
    assert.deepEqual(scan(consumer(text)).consumers, [consumer(text).path], text);
});

void test("spreads and unresolved values do not hide a known single-consumer warning", () => {
  for (const jsx of [
    `<Button size={size}/>`,
    `<Button size={active ? "compact" : size}/>`,
    `<Button {...props}/>`,
  ]) {
    const file = view(`<Button size="compact"/>${jsx}`);
    assert.deepEqual(
      singleUseVariants([variant], [definition, file]),
      warning(file, [file.path]),
      jsx,
    );
  }
  const unknown = view(`<Button {...props}/>`);
  assert.deepEqual(scan(unknown), { variant, consumers: [], unknown: [unknown.path] });
  const dynamic = view(`<Button size={size}/>`);
  assert.deepEqual(scan(dynamic), { variant, consumers: [], unknown: [dynamic.path] });
});

void test("factory calls count known values and retain uncertainty for other arguments", () => {
  const file = consumer(`import { buttonVariants as styles } from "@/components/ui/button";
    styles({ size: active ? "compact" : "large" });
    styles({ size: "compact" });`);
  assert.deepEqual(scan(file), { variant, consumers: [file.path], unknown: [] });
  const spread = { ...file, text: `${file.text} styles({ ...props });` };
  assert.deepEqual(scan(spread), { variant, consumers: [file.path], unknown: [file.path] });
  const dynamic = consumer(
    `import { buttonVariants } from "@/components/ui/button"; buttonVariants(options);`,
  );
  assert.deepEqual(scan(dynamic), { variant, consumers: [], unknown: [dynamic.path] });
});

void test("context-mediated internal factory calls are unknown, not proven unused", () => {
  const source = {
    path: "apps/web/src/components/ui/tabs.tsx",
    text: `import * as React from "react";
      import { cva } from "class-variance-authority";
      const Presentation = React.createContext({ variant: "default", listLayout: "default" });
      const tabsListVariants = cva("", {
        variants: {
          variant: { default: "", line: "" },
          layout: { default: "", fill: "", scroll: "" },
          size: { default: "", compact: "" }
        },
        defaultVariants: { variant: "default", layout: "default", size: "default" }
      });
      export function Tabs({ variant, listLayout, children }: any) {
        return <Presentation.Provider value={{ variant, listLayout }}>{children}</Presentation.Provider>;
      }
      export function TabsList(props: object) {
        const { variant, listLayout } = React.useContext(Presentation);
        return <div {...props} className={tabsListVariants({ variant, layout: listLayout })}/>;
      }`,
  };
  const file = consumer(`import { Tabs, TabsList } from "@/components/ui/tabs";
    const view = <Tabs variant="line" listLayout="fill"><TabsList/></Tabs>;`);
  assert.deepEqual(
    variantUsage(declaredVariants([source]), [source, file]),
    [
      { group: "variant", value: "line", unknown: [source.path] },
      { group: "layout", value: "fill", unknown: [source.path] },
      { group: "layout", value: "scroll", unknown: [source.path] },
      { group: "size", value: "compact", unknown: [] },
    ].map(({ group, value, unknown }) => ({
      variant: { file: source.path, factory: "tabsListVariants", group, value },
      consumers: [],
      unknown,
    })),
  );
});

void test("typed prop forwarding still permits proving an unused variant", () => {
  const source = {
    ...definition,
    text: `import { cva, type VariantProps } from "class-variance-authority";
      const buttonVariants = cva("", { variants: { size: { compact: "" } } });
      export function Button({ size }: VariantProps<typeof buttonVariants>) {
        return <button className={buttonVariants({ size })}/>;
      }`,
  };
  assert.deepEqual(variantUsage([variant], [source, view(`<Button/>`)]), [
    { variant, consumers: [], unknown: [] },
  ]);
});

void test("indirect imports and exports stay unknown, not proven unused", () => {
  for (const extra of [
    `const props = { as: Button };`,
    `export { Button };`,
    `export { Button } from "@/components/ui/button";`,
    `export * from "@/components/ui/button";`,
    `const module = import("@/components/ui/button");`,
  ]) {
    const file = view("", extra);
    assert.deepEqual(scan(file), { variant, consumers: [], unknown: [file.path] }, extra);
  }
  const barrel = consumer(
    `export { Button as Action } from "./ui/button";`,
    "apps/web/src/components/index.ts",
  );
  assert.deepEqual(scan(barrel), { variant, consumers: [], unknown: [barrel.path] });
});

void test("ignores comments, markup examples, and unrelated object values", () => {
  const file = view(
    `<Button title={'size="compact"'}/>`,
    `
    // <Button size="compact"/>
    const example = '<Button size="compact"/>';
    const props = { size: "compact" };
  `,
  );
  assert.deepEqual(scan(file), { variant, consumers: [], unknown: [] });
});

void test("supports relative imports and a separate variants factory module", () => {
  const factory = {
    path: definition.path.replace(".tsx", "-variants.ts"),
    text: `import { cva } from "class-variance-authority";
      export const buttonVariants = cva("", { variants: { size: { compact: "" } } });`,
  };
  const candidate = { ...variant, file: factory.path };
  const file = consumer(
    `import { Button } from "../components/ui/button"; const view = <Button size="compact"/>;`,
  );
  assert.deepEqual(singleUseVariants([candidate], [factory, definition, file]), [
    { variant: candidate, consumer: file.path, unknown: [] },
  ]);
});

void test("ambiguous ownership stays unknown and invalid sources fail the scan", () => {
  const ambiguous = { ...definition, text: `${definition.text} const otherVariants = cva("");` };
  assert.ok(variantUsage([variant], [ambiguous])[0]!.unknown.length > 0);
  const broken = consumer(`export const broken = <`);
  assert.throws(() => scan(broken), { message: `Cannot parse ${broken.path}` });
});

void test("reads only actual CVA variant keys with the matching defaults", () => {
  const file = consumer(`
    import { cva as variants } from "class-variance-authority";
    const example = { variants: { fake: { unused: "" } } };
    const oneVariants = variants("}", {
      variants: { size: { default: "", compact: ["a", { b: "}" }], large: "" }, active: { true: "", false: "" } },
      defaultVariants: { size: "large" }
    });
    const twoVariants = variants("", {
      variants: { size: { compact: "", large: "" } }, defaultVariants: { size: "compact" }
    });
  `);
  assert.deepEqual(declaredVariants([file]), [
    { file: file.path, factory: "oneVariants", group: "size", value: "compact" },
    { file: file.path, factory: "twoVariants", group: "size", value: "large" },
  ]);
});
