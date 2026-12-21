import "@/components/test-support";
import type { JsonObject } from "@substrate/contracts/harness-runtime";
import { interfaceState } from "@substrate/contracts/interfaces/runtime";

import { Button } from "@/components/ui/button";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Runtime } from "psychoscript";

const { ActionProvider, Renderer, StateProvider, VisibilityProvider, createStateStore } =
  await import("@json-render/react");
type Spec = import("@json-render/react").Spec;
type ComponentRegistry = import("@json-render/react").ComponentRegistry;

const registry: ComponentRegistry = {
  Stack: ({ children }) => <div>{children}</div>,
  Button: ({ element, emit }) => (
    <Button onClick={() => emit("press")}>{String(element.props.label)}</Button>
  ),
};

const rows = [
  { id: "first", title: "First draft", version: 1, done: false, detail: { text: "First body" } },
  { id: "second", title: "Second draft", version: 2, done: true, detail: { text: "Second body" } },
];

function repeatedSpec(action: string, params: JsonObject): Spec {
  return {
    root: "list",
    elements: {
      list: {
        type: "Stack",
        props: {},
        repeat: { statePath: "/rows", key: "id" },
        children: ["card"],
      },
      card: { type: "Stack", props: {}, children: ["button"] },
      button: {
        type: "Button",
        props: { label: { $item: "title" } },
        on: { press: { action, params } },
      },
    },
  };
}

for (const [action, source] of [
  [
    "openDraft",
    'const selected=state.all.find(row=>row.id===params.id)\nif(!selected)throw Error("Refresh the library and try again.")\nreturn {selected,showDetail:true}',
  ],
  [
    "edit",
    'const row=state.all.find(row=>row.id===params.id)\nif(!row)throw Error("Refresh and open this contact again.")\nreturn {editId:row.id,version:row.version,editing:true}',
  ],
] as const) {
  test(`${action} receives row values rather than state paths, including after filtering and reordering`, async () => {
    const store = createStateStore({ all: rows, rows });
    const runtime = Runtime.make();
    const calls: JsonObject[] = [];
    const outcomes: unknown[] = [];
    const spec = repeatedSpec(action, {
      id: { $item: "id" },
      version: { $item: "version" },
      done: { $item: "done" },
      detail: { $item: "detail" },
      index: { $index: true },
      literal: "/rows/0/id",
      global: { $state: "/literal" },
    });
    store.set("/literal", "/keep-this-path");
    const ui = render(
      <StateProvider store={store}>
        <VisibilityProvider>
          <ActionProvider
            handlers={{
              [action]: async (params) => {
                calls.push(interfaceState.parse(params));
                outcomes.push(
                  await runtime.execute(source, {
                    bindings: {
                      state: interfaceState.parse(store.getSnapshot()),
                      params: interfaceState.parse(params),
                    },
                  }),
                );
              },
            }}
          >
            <Renderer spec={spec} registry={registry} />
          </ActionProvider>
        </VisibilityProvider>
      </StateProvider>,
    );
    try {
      await act(async () => fireEvent.click(ui.getByRole("button", { name: "Second draft" })));
      expect(calls[0]).toEqual({
        id: "second",
        version: 2,
        done: true,
        detail: { text: "Second body" },
        index: 1,
        literal: "/rows/0/id",
        global: "/keep-this-path",
      });
      expect(outcomes[0]).toMatchObject({
        ok: true,
        value:
          action === "openDraft"
            ? { selected: rows[1], showDetail: true }
            : { editId: "second", version: 2, editing: true },
      });
      await act(async () => store.set("/rows", [rows[1]]));
      await act(async () => fireEvent.click(ui.getByRole("button", { name: "Second draft" })));
      expect(calls[1]).toEqual({ ...calls[0], index: 0 });
      expect(outcomes[1]).toMatchObject({ ok: true });
      await act(async () => store.set("/rows", [rows[1], rows[0]]));
      await act(async () => fireEvent.click(ui.getByRole("button", { name: "First draft" })));
      expect(calls[2]).toMatchObject({ id: "first", index: 1, done: false, version: 1 });
      expect(outcomes[2]).toMatchObject({ ok: true });
    } finally {
      ui.unmount();
    }
  });
}

test("watch-triggered row scripts also receive values without losing their repeat scope", async () => {
  const store = createStateStore({ rows, revision: 0 });
  const calls: unknown[] = [];
  const spec = repeatedSpec("inspect", {});
  spec.elements.button!.watch = {
    "/revision": { action: "inspect", params: { id: { $item: "id" }, done: { $item: "done" } } },
  };
  const ui = render(
    <StateProvider store={store}>
      <VisibilityProvider>
        <ActionProvider
          handlers={{
            inspect: (params) => {
              calls.push(params);
            },
          }}
        >
          <Renderer spec={spec} registry={registry} />
        </ActionProvider>
      </VisibilityProvider>
    </StateProvider>,
  );
  try {
    expect(calls).toEqual([]);
    await act(async () => store.set("/revision", 1));
    expect(calls).toEqual([
      { id: "first", done: false },
      { id: "second", done: true },
    ]);
  } finally {
    ui.unmount();
  }
});

for (const [action, params, path, expected] of [
  ["setState", { statePath: { $item: "done" }, value: true }, "/rows/0/done", true],
  ["pushState", { statePath: { $item: "items" }, value: "new" }, "/rows/0/items", ["old", "new"]],
  ["removeState", { statePath: { $item: "items" }, index: 0 }, "/rows/0/items", []],
] as const) {
  test(`built-in ${action} retains its path-valued statePath parameter`, async () => {
    const store = createStateStore({ rows: rows.map((row) => ({ ...row, items: ["old"] })) });
    const spec = repeatedSpec(action, params);
    const ui = render(
      <StateProvider store={store}>
        <VisibilityProvider>
          <ActionProvider>
            <Renderer spec={spec} registry={registry} />
          </ActionProvider>
        </VisibilityProvider>
      </StateProvider>,
    );
    try {
      await act(async () => fireEvent.click(ui.getByRole("button", { name: "First draft" })));
      expect(store.get(path)).toEqual(expected);
      expect(store.get("/rows/1")).toEqual({ ...rows[1], items: ["old"] });
    } finally {
      ui.unmount();
    }
  });
}
