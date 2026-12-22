import "@/components/test-support";
import type { JsonObject } from "@substrate/contracts/harness-runtime";
import { interfaceState } from "@substrate/contracts/interfaces/runtime";

import { interfacesGuide } from "../../../../../packages/contracts/src/agent-tools/skills/interfaces";
import { Button } from "@/components/ui/button";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Runtime } from "psychoscript";

const { ActionProvider, Renderer, StateProvider, VisibilityProvider, createStateStore } =
  await import("@json-render/react");
type Spec = import("@json-render/react").Spec;

const rows = [
  { id: "first", title: "First draft", version: 1 },
  { id: "second", title: "Second draft", version: 2 },
];

for (const [action, source] of [
  [
    "openDraft",
    'const selected=state.all.find(row=>row.id===params.taskId)\nif(!selected)throw Error("Refresh the library and try again.")\nreturn {selected,showDetail:true}',
  ],
  [
    "edit",
    'const row=state.all.find(row=>row.id===params.taskId)\nif(!row)throw Error("Refresh and open this contact again.")\nreturn {editId:row.id,version:row.version,editing:true}',
  ],
] as const) {
  test(`${action} uses the guide's row ID expression after filtering and reordering`, async () => {
    const example = JSON.parse(
      interfacesGuide.skill.content.split("```json\n")[1]!.split("```")[0]!,
    );
    const params: JsonObject = example.spec.elements.done.on.press.params;
    const spec: Spec = {
      root: "list",
      elements: {
        list: {
          type: "Stack",
          props: {},
          repeat: { statePath: "/rows", key: "id" },
          children: ["button"],
        },
        button: {
          type: "Button",
          props: { label: { $item: "title" } },
          on: { press: { action, params } },
        },
      },
    };
    const store = createStateStore({ all: rows, rows });
    const runtime = Runtime.make();
    const outcomes: unknown[] = [];
    const ui = render(
      <StateProvider store={store}>
        <VisibilityProvider>
          <ActionProvider
            handlers={{
              [action]: async (resolved) => {
                outcomes.push(
                  await runtime.execute(source, {
                    bindings: {
                      state: interfaceState.parse(store.getSnapshot()),
                      params: interfaceState.parse(resolved),
                    },
                  }),
                );
              },
            }}
          >
            <Renderer
              spec={spec}
              registry={{
                Stack: ({ children }) => <div>{children}</div>,
                Button: ({ element, emit }) => (
                  <Button onClick={() => emit("press")}>{String(element.props.label)}</Button>
                ),
              }}
            />
          </ActionProvider>
        </VisibilityProvider>
      </StateProvider>,
    );
    try {
      for (const displayed of [rows, [rows[1]], [rows[1], rows[0]]]) {
        await act(async () => store.set("/rows", displayed));
        await act(async () => fireEvent.click(ui.getByRole("button", { name: "Second draft" })));
        expect(outcomes.at(-1)).toMatchObject({
          ok: true,
          value:
            action === "openDraft"
              ? { selected: rows[1], showDetail: true }
              : { editId: "second", version: 2, editing: true },
        });
      }
    } finally {
      ui.unmount();
    }
  });
}
