import { scanUnusedComponentProps } from "./unused-component-props.ts";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

function scan(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "web-props-"));
  try {
    for (const [file, text] of Object.entries(files)) {
      const path = join(root, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    return scanUnusedComponentProps(root).map(({ component, prop }) => `${component}.${prop}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const component = `
export function MessageList({ beginning, title }: { beginning?: string; title: string }) {
  return <div>{beginning}{title}</div>;
}`;

await test("finds a prop read by the component but never supplied by callers", () => {
  assert.deepEqual(
    scan({
      "src/list.tsx": component,
      "src/app.tsx": `import { MessageList } from "./list"; const app = <MessageList title="Hello" />;`,
    }),
    ["MessageList.beginning"],
  );
});

await test("counts aliased imports, re-exports, and a prop supplied by any caller", () => {
  assert.deepEqual(
    scan({
      "src/list.tsx": component,
      "src/index.ts": `export { MessageList } from "./list";`,
      "src/app.tsx": `import { MessageList as List } from "@/index";
      const app = <><List title="Hello" /><List title="Hello" beginning="Start" /></>;`,
    }),
    [],
  );
});

await test("counts typed JSX spread properties", () => {
  assert.deepEqual(
    scan({
      "src/list.tsx": component,
      "src/app.tsx": `import { MessageList } from "./list";
      const props: { title: string; beginning?: string } = { title: "Hello" };
      const app = <MessageList {...props} />;`,
    }),
    [],
  );
});

await test("skips callers with unknown or open-ended spreads", () => {
  for (const type of [
    "any",
    "{ [key: string]: unknown }",
    "unknown",
    "{ title: string } | { beginning: string }",
  ]) {
    assert.deepEqual(
      scan({
        "src/list.tsx": component,
        "src/app.tsx": `import { MessageList } from "./list";
        declare const props: ${type}; const app = <MessageList {...props} />;`,
      }),
      [],
    );
  }
});

await test("resolves default imports and namespace imports through barrel exports", () => {
  assert.deepEqual(
    scan({
      "src/list.tsx": component,
      "src/default.ts": `export { MessageList as default } from "./list";`,
      "src/index.ts": `export * from "./list";`,
      "src/app.tsx": `import List from "./default"; import * as UI from "./index";
      const app = <><List title="Hello" /><UI.MessageList title="Hello" beginning="Start" /></>;`,
    }),
    [],
  );
});

await test("does not treat an unrelated component with the same name as a caller", () => {
  assert.deepEqual(
    scan({
      "src/list.tsx": component,
      "src/other.tsx": `export function MessageList(props: { beginning?: string }) {
      return <div>{props.beginning}</div>;
    }`,
      "src/app.tsx": `import { MessageList } from "./list";
      import { MessageList as Other } from "./other";
      const app = <><MessageList title="Hello" /><Other beginning="Start" /></>;`,
    }),
    ["MessageList.beginning"],
  );
});

await test("skips a component passed as a value instead of rendered directly", () => {
  assert.deepEqual(
    scan({
      "src/list.tsx": component,
      "src/app.tsx": `import { MessageList } from "./list";
      const wrapped = memo(MessageList); const app = <MessageList title="Hello" />;`,
    }),
    [],
  );
});

await test("handles local arrow components, named props, and defaults without suggesting auto-removal", () => {
  assert.deepEqual(
    scan({
      "src/app.tsx": `interface Props { heading?: string; children?: string; required: string }
      const Panel = (props: Props) => <div>{props.heading}{props.children}</div>;
      function Welcome({ label = "Welcome" }: { label?: string }) { return <div>{label}</div> }
      const app = <><Panel required="yes">Child</Panel><Welcome /></>;`,
    }),
    ["Panel.heading", "Welcome.label"],
  );
});

await test("does not report components without callers or props from inherited contracts", () => {
  assert.deepEqual(
    scan({
      "src/app.tsx": `type Base = { native?: string };
      interface Props extends Base { local?: string }
      function Panel(props: Props) { return <div>{props.local}</div> }
      function Unused(props: { value?: string }) { return <div>{props.value}</div> }
      const app = <Panel />;`,
    }),
    ["Panel.local"],
  );
});

await test("limits scanning to web src, including test callers but excluding other packages", () => {
  assert.deepEqual(
    scan({
      "src/list.tsx": component,
      "src/list.test.tsx": `import { MessageList } from "./list"; const app = <MessageList title="test" />;`,
      "other/app.tsx": `import { MessageList } from "../src/list"; const app = <MessageList title="x" beginning="x" />;`,
    }),
    ["MessageList.beginning"],
  );
});
