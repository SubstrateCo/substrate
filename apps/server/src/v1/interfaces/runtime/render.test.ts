import type { InterfaceDefinition, InterfaceNode } from "@substrate/contracts/interfaces";

import { interfaceRuntimeLimits } from "./bootstrap.mts";
import { InterfaceRenderError } from "./limits";
import type { InterfaceRenderFailure } from "./limits";
import { renderInterface } from "./render";
import { expect, test } from "bun:test";

const source = {
  key: "rows",
  tableId: "11111111-1111-4111-8111-111111111111",
  columns: ["22222222-2222-4222-8222-222222222222"],
  optional: false,
};
const text: InterfaceNode = { type: "Text", props: { text: "Ready" }, children: [] };
const definition = (script: string): InterfaceDefinition => ({ sources: [source], script });

async function expectFailure(result: Promise<InterfaceNode>, code?: InterfaceRenderFailure) {
  try {
    await result;
    throw new Error("Program unexpectedly succeeded");
  } catch (error) {
    expect(error).toBeInstanceOf(InterfaceRenderError);
    if (!(error instanceof InterfaceRenderError)) throw error;
    expect(error.message).toBe("Interface rendering could not be completed.");
    expect(JSON.stringify(error)).not.toContain("secret-token");
    if (code) expect(error.code).toBe(code);
  }
}

test("static trees are validated and copied without requiring a script runtime", async () => {
  const result = await renderInterface({ sources: [], root: text }, {});
  expect(result).toEqual(text);
  expect(result).not.toBe(text);
  await expectFailure(
    renderInterface({ sources: [], root: { ...text, props: { href: "https://example.com" } } }, {}),
    "invalid_output",
  );
});

test("PsychoScript renders only the declared source inputs", async () => {
  const result = await renderInterface(
    definition(
      'return {type:"Text",props:{text:data.rows.map(row=>row.name).join(", ")+":"+typeof data.secret}};',
    ),
    { rows: [{ name: "Ada" }, { name: "Lin" }], secret: [{ token: "private" }] },
  );
  expect(result).toEqual({ type: "Text", props: { text: "Ada, Lin:undefined" }, children: [] });
});

test("concurrent viewers and successive runs never share globals or mutated inputs", async () => {
  const input = { rows: [{ name: "Original" }] };
  const script = definition(
    'data.rows[0].name="Changed"; Object.prototype.privateValue="one"; return {type:"Text",props:{text:data.rows[0].name}};',
  );
  const [first, second] = await Promise.all([
    renderInterface(script, input),
    renderInterface(
      definition(
        'return {type:"Text",props:{text:data.rows[0].name+":"+typeof ({}).privateValue}};',
      ),
      input,
    ),
  ]);
  expect(first.props.text).toBe("Changed");
  expect(second.props.text).toBe("Original:undefined");
  expect(input.rows[0]?.name).toBe("Original");
  expect(
    (
      await renderInterface(
        definition('return {type:"Text",props:{text:typeof ({}).privateValue}};'),
        {},
      )
    ).props.text,
  ).toBe("undefined");
});

test.each([
  "fetch",
  "process",
  "Bun",
  "require",
  "globalThis",
  "WebSocket",
  "setTimeout",
  "console",
  "Buffer",
  "Uint8Array",
  "ArrayBuffer",
  "TextEncoder",
  "crypto",
])("guest has no %s capability", async (name) => {
  const result = await renderInterface(
    definition(`return {type:"Text",props:{text:typeof ${name}}};`),
    {},
  );
  expect(result.props.text).toBe("undefined");
});

test.each([
  'return ({}).constructor.constructor("return process")();',
  'return await import("node:fs");',
  'import fs from "node:fs"; return fs.readFileSync(".env");',
  'return fetch("https://example.com");',
  'return {type:"Text",props:{onClick:"unsafe"}};',
  'return {type:"iframe",props:{src:"https://example.com"}};',
  'return {type:"Text",props:{text:"x".repeat(4001)}};',
  "return undefined;",
  'return "<script>alert(1)</script>";',
  'return {type:"Text",props:{text:()=>"unsafe"}};',
  'throw new Error("private row: secret-token");',
  'return {type:"Text",props:{},children:Array.from({length:3001},()=>({type:"Text"}))};',
  'let root={type:"Text"}; for(let i=0;i<30;i++) root={type:"Stack",children:[root]}; return root;',
])("unsafe or invalid programs fail without leaking diagnostics: %s", async (script) => {
  await expectFailure(renderInterface(definition(script), {}));
});

test("bounds input bytes, nesting, non-JSON objects and accessors before starting a process", async () => {
  const script = definition('return {type:"Text"};');
  const cycle: unknown[] = [];
  cycle.push(cycle);
  type NestedInput = NestedInput[];
  let nested: NestedInput = [];
  for (let depth = 0; depth < 40; depth++) nested = [nested];
  let getterCalls = 0;
  const getter = Object.defineProperty({}, "private", {
    enumerable: true,
    get() {
      getterCalls++;
      return "secret";
    },
  });
  const inputs = [
    { rows: ["x".repeat(interfaceRuntimeLimits.inputBytes)] },
    { rows: cycle },
    { rows: [nested] },
    { rows: [new Date()] },
    { rows: [getter] },
    { rows: [Object.defineProperty({}, "toJSON", { value: () => "secret" })] },
  ];
  for (const input of inputs) await expectFailure(renderInterface(script, input), "invalid_input");
  expect(getterCalls).toBe(0);
});

test("the parent kills a native operation that cannot observe the interpreter timeout", async () => {
  const started = performance.now();
  await expectFailure(
    renderInterface(
      definition('return {type:"Text",props:{text:String(/(a+)+$/.test("a".repeat(100)+"!"))}};'),
      {},
    ),
    "failed",
  );
  expect(performance.now() - started).toBeLessThan(interfaceRuntimeLimits.wallMs + 2_000);
  expect(await renderInterface(definition(`return ${JSON.stringify(text)};`), {})).toEqual(text);
}, 10_000);

test("bounds script size and enforces exactly one render mode", async () => {
  await expectFailure(
    renderInterface(definition("x".repeat(interfaceRuntimeLimits.scriptBytes + 1)), {}),
    "invalid_input",
  );
  await expectFailure(renderInterface({ sources: [] }, {}), "invalid_input");
  await expectFailure(
    renderInterface({ sources: [], root: text, script: "return {}" }, {}),
    "invalid_input",
  );
});

test("infinite execution, heap exhaustion and oversized output leave subsequent runs usable", async () => {
  for (const script of [
    "while(true) {}",
    "let values=[]; while(true) values.push(Array(100000).fill(123));",
    'return {type:"Text",props:{text:"x".repeat(600000)}};',
  ]) {
    await expectFailure(renderInterface(definition(script), {}));
  }
  expect(await renderInterface(definition(`return ${JSON.stringify(text)};`), {})).toEqual(text);
}, 15_000);

test("the process concurrency budget rejects excess work without a waiting queue", async () => {
  const running = Array.from({ length: interfaceRuntimeLimits.concurrentRuns }, () =>
    expectFailure(renderInterface(definition("while(true) {}"), {}), "failed"),
  );
  await expectFailure(renderInterface(definition("return {}"), { rows: [new Date()] }), "busy");
  expect(await renderInterface({ sources: [], root: text }, {})).toEqual(text);
  await Promise.all(running);
  const retries = Array.from({ length: interfaceRuntimeLimits.concurrentRuns }, () =>
    renderInterface(definition(`return ${JSON.stringify(text)};`), {}),
  );
  expect(await Promise.all(retries)).toEqual(retries.map(() => text));
});
