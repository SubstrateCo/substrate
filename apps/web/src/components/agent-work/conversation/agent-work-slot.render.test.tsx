import type { MessageWork } from "@substrate/contracts/agent-work/presentation/conversation/message-work-store";

import type { AgentWorkRenderer } from "./agent-work-context";
import { isCompiled, renderCounter } from "@/components/test-support";
import { act, render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { AgentWorkContext } = await import("./agent-work-context");
const { createAgentWorkStore, emptyMessageWork } =
  await import("@substrate/contracts/agent-work/presentation/conversation/message-work-store");
const { AgentWorkBadge, AgentWorkMessages, AgentWorkMood, AgentWorkSlot, AgentWorkStatus } =
  await import("./agent-work-slot");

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
