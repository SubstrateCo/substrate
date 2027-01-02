import type { ReferenceTab } from "@substrate/contracts/messaging/references";

import { createRef, useState } from "react";

import { appProviders } from "@/components/test-support";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, test } from "bun:test";

const { ReferencePickerView } = await import("./reference-picker-view");
const { EntityReference } = await import("./entity-reference");
const { ReferencePickerLink } = await import("./reference-picker-context");
const Providers = await appProviders();

test("same-named conversation agents show their owners and insert the chosen structured mention", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const inserted: unknown[] = [];
  const agent = {
    id,
    kind: "agent" as const,
    title: "Research",
    ownerName: "Ada",
  };
  const view = render(
    <Providers>
      <ReferencePickerView
        conversationId="here"
        query="research"
        kind="agent"
        kinds={["all", "person", "agent"]}
        results={[
          { ...agent, id: "22222222-2222-4222-8222-222222222222", ownerName: "Bob" },
          agent,
        ]}
        onKindChange={() => {}}
        onInsert={(token, reference) => inserted.push({ token, reference })}
      />
    </Providers>,
  );
  try {
    expect(view.getByRole("option", { name: "Research Bob" })).toBeDefined();
    fireEvent.click(view.getByRole("option", { name: "Research Ada" }));
    expect(inserted).toEqual([
      {
        token: `@[agent:${id}]`,
        reference: { id, kind: "agent", label: agent.title, status: undefined },
      },
    ]);
  } finally {
    view.unmount();
  }
});

test("thread suggestions distinguish the current channel and preserve search order", () => {
  const view = render(
    <Providers>
      <ReferencePickerView
        conversationId="here"
        query="launch"
        kind="thread"
        kinds={["channel", "thread"]}
        results={[
          {
            id: "a",
            kind: "thread",
            title: "Launch",
            conversationId: "other",
            conversationName: "Sales",
          },
          {
            id: "b",
            kind: "thread",
            title: "Launch plan",
            conversationId: "here",
            conversationName: "Engineering",
          },
        ]}
        onKindChange={() => {}}
        onInsert={() => {}}
      />
    </Providers>,
  );
  try {
    const options = view.getAllByRole("option");
    expect(options[0]?.textContent).toContain("In Sales");
    expect(options[1]?.textContent).toContain("In this channel");
  } finally {
    view.unmount();
  }
});

test("a failed reference search keeps retry available without suggesting unavailable actions", () => {
  let retries = 0;
  const view = render(
    <Providers>
      <ReferencePickerView
        query="launch"
        kind="all"
        kinds={["all", "task"]}
        results={[]}
        error={new Error("Search failed")}
        onRetry={() => retries++}
        onKindChange={() => {}}
        onInsert={() => {}}
      />
    </Providers>,
  );
  try {
    expect(view.getByRole("alert").textContent).toContain("Couldn’t search references");
    expect(view.queryByText(/Search by name/)).toBeNull();
    expect(view.queryByText("Navigate")).toBeNull();
    expect(view.queryByText("Insert")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Try again" }));
    expect(retries).toBe(1);
  } finally {
    view.unmount();
  }
});

test("cached task mentions and picker choices omit hidden status and project details", async () => {
  const handle = createRef<import("./reference-picker-context").ReferencePickerHandle>();
  const id = "11111111-1111-4111-8111-111111111111";
  const inserted: unknown[] = [];
  const view = render(
    <Providers>
      <EntityReference
        reference={{
          id,
          kind: "task",
          label: "Review launch",
          status: { value: "completed", label: "Completed" },
        }}
      />
      <ReferencePickerLink
        value={{ listId: "mentions", handle, onActiveOptionChange: () => {}, onDismiss: () => {} }}
      >
        <ReferencePickerView
          query=""
          kind="task"
          kinds={["task"]}
          results={[
            {
              id,
              kind: "task",
              title: "Review launch",
              locationTitle: "Hidden project",
              status: "completed",
            },
          ]}
          onKindChange={() => {}}
          onInsert={(_, reference) => inserted.push(reference)}
        />
      </ReferencePickerLink>
    </Providers>,
  );
  try {
    expect(view.getAllByText("Review launch")).toHaveLength(2);
    expect(view.queryByText(/Completed|Hidden project/)).toBeNull();
    await act(async () => handle.current?.choose());
    expect(inserted).toEqual([{ id, kind: "task", label: "Review launch", status: undefined }]);
  } finally {
    view.unmount();
  }
});

test("reference type narrowing is explicit and keyboard filtering never cycles through hidden kinds", async () => {
  const handle = createRef<import("./reference-picker-context").ReferencePickerHandle>();
  const changes: ReferenceTab[] = [];
  const inserted: string[] = [];
  function Picker() {
    const [kind, setKind] = useState<ReferenceTab>("all");
    return (
      <ReferencePickerLink
        value={{
          listId: "references",
          handle,
          onActiveOptionChange: () => {},
          onDismiss: () => {},
        }}
      >
        <ReferencePickerView
          query=""
          kind={kind}
          kinds={["all", "task", "calendar_event"]}
          results={[
            { id: "11111111-1111-4111-8111-111111111111", kind: "task", title: "Launch checklist" },
          ]}
          onKindChange={(next) => {
            changes.push(next);
            setKind(next);
          }}
          onInsert={(token) => inserted.push(token)}
        />
      </ReferencePickerLink>
    );
  }
  const view = render(
    <Providers>
      <Picker />
    </Providers>,
  );
  try {
    await act(async () => handle.current?.cycle(1));
    expect(changes).toEqual([]);
    expect(document.activeElement).toBe(view.getByRole("button", { name: /^Filter$/ }));
    fireEvent.click(view.getByRole("button", { name: /^Filter$/ }));
    fireEvent.click(await view.findByRole("option", { name: "Type" }));
    fireEvent.click(await view.findByRole("option", { name: /Tasks.*@task:/ }));
    await waitFor(() => expect(changes).toEqual(["task"]));
    fireEvent.click(view.getByRole("button", { name: "Remove Type filter" }));
    expect(changes).toEqual(["task", "all"]);
    await act(async () => handle.current?.choose());
    expect(inserted).toEqual(["@[task:11111111-1111-4111-8111-111111111111]"]);
  } finally {
    view.unmount();
    await act(async () => {});
  }
});

test("channel references keep their separate channel and thread keyboard scopes", async () => {
  const handle = createRef<import("./reference-picker-context").ReferencePickerHandle>();
  const changes: ReferenceTab[] = [];
  function Picker() {
    const [kind, setKind] = useState<ReferenceTab>("channel");
    return (
      <ReferencePickerLink
        value={{
          listId: "conversations",
          handle,
          onActiveOptionChange: () => {},
          onDismiss: () => {},
        }}
      >
        <ReferencePickerView
          query=""
          kind={kind}
          kinds={["channel", "thread"]}
          results={[]}
          onKindChange={(next) => {
            changes.push(next);
            setKind(next);
          }}
          onInsert={() => {}}
        />
      </ReferencePickerLink>
    );
  }
  const view = render(
    <Providers>
      <Picker />
    </Providers>,
  );
  try {
    await act(async () => handle.current?.cycle(1));
    await act(async () => handle.current?.cycle(-1));
    expect(changes).toEqual(["thread", "channel"]);
  } finally {
    view.unmount();
    await act(async () => {});
  }
});
