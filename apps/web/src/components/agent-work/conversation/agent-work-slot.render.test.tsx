import type { AgentWorkRenderer } from "./agent-work-context";
import type { MessageWork } from "./agent-work-store";
import { useVisibleTurns, type PaneVisibility } from "./turn-visibility";
import { isCompiled, renderCounter } from "@/components/test-support";
import { act, render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { AgentWorkContext } = await import("./agent-work-context");
const { createAgentWorkStore, emptyMessageWork } = await import("./agent-work-store");
const {
  AgentWorkBadge,
  AgentWorkMessages,
  AgentWorkMood,
  AgentWorkNotice,
  AgentWorkSlot,
  AgentWorkStatus,
} = await import("./agent-work-slot");

const slots = renderCounter();

/** A renderer whose slot output records which message it rendered. */
function renderer(work: Record<string, Partial<MessageWork>>): AgentWorkRenderer {
  const view = (messageId: string): MessageWork => ({ ...emptyMessageWork, ...work[messageId] });
  const next: AgentWorkRenderer = {
    forMessages: () => next,
    work: ({ id }) => {
      slots.hit(id);
      return null;
    },
    status: (messageId) => {
      slots.hit(messageId);
      return null;
    },
    badge: (messageId) => {
      slots.hit(messageId);
      return null;
    },
    mood: (messageId) => view(messageId).mood,
    pendingReply: () => false,
    pendingKey: "",
    view,
    notice: () => null,
  };
  return next;
}

const messageIds = Array.from({ length: 100 }, (_, index) => `m${index}`);

function Rows() {
  return messageIds.map((id) => (
    <div key={id}>
      <AgentWorkMood messageId={id}>
        {(mood) => {
          slots.hit(id);
          return mood;
        }}
      </AgentWorkMood>
      <AgentWorkBadge messageId={id} />
      <AgentWorkStatus messageId={id} />
      <AgentWorkSlot messageId={id} fromAgent={false} />
    </div>
  ));
}

test("the slot module is the compiled production module", () => {
  // The slots themselves only read a hook; the provider beside them shows the compiler ran.
  expect(isCompiled(AgentWorkMessages)).toBe(true);
});

test("a status update for one of 100 messages renders that message's 4 slots, not 400", () => {
  const turn = { id: "turn", status: "running" };
  const store = createAgentWorkStore(renderer({ m7: { status: [turn], mood: "working" } }));
  const view = render(
    <AgentWorkContext.Provider value={store}>
      <Rows />
    </AgentWorkContext.Provider>,
  );
  expect(slots.total()).toBe(400);
  slots.reset();

  const finished = { id: "turn", status: "completed" };
  act(() => store.set(renderer({ m7: { status: [finished], mood: null } })));
  expect(slots.counts()).toEqual({ m7: 4 });

  // A refresh that changes no message's work renders no slot.
  slots.reset();
  act(() => store.set(renderer({ m7: { status: [finished], mood: null } })));
  expect(slots.total()).toBe(0);
  view.unmount();
});

function PaneNotice({ visibility }: { visibility: PaneVisibility }) {
  const { visibleIds } = useVisibleTurns(visibility.turns);
  return <span>{visibleIds.has("turn") ? "inline" : "composer"}</span>;
}

test("a visible turn in the channel cannot hide the thread's fallback", () => {
  const panes = new Map<string, PaneVisibility>();
  const source = renderer({});
  source.forMessages = (_ids, thread, visibility) => {
    panes.set(thread ?? "main", visibility);
    return { ...source, notice: () => <PaneNotice visibility={visibility} /> };
  };
  const view = render(
    <AgentWorkContext.Provider value={createAgentWorkStore(source)}>
      <AgentWorkMessages messageIds={new Set(["root"])} threadId={null}>
        <div data-testid="main">
          <AgentWorkNotice threadId={null} />
        </div>
      </AgentWorkMessages>
      <AgentWorkMessages messageIds={new Set(["root", "reply"])} threadId="root">
        <div data-testid="thread">
          <AgentWorkNotice threadId="root" />
        </div>
      </AgentWorkMessages>
    </AgentWorkContext.Provider>,
  );
  expect(view.getByTestId("main").textContent).toBe("composer");
  expect(view.getByTestId("thread").textContent).toBe("composer");
  const element = document.createElement("span");
  act(() => panes.get("main")!.turns.change("turn", element, true));
  expect(view.getByTestId("main").textContent).toBe("inline");
  expect(view.getByTestId("thread").textContent).toBe("composer");
  act(() => panes.get("main")!.turns.change("turn", element, false));
  expect(view.getByTestId("main").textContent).toBe("composer");
  view.unmount();
});
