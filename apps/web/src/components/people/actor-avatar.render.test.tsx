import type { Mood } from "@substrate/agent-avatars/config";
import type { PresenceState } from "@substrate/contracts/presence";

import { renderCounter } from "@/components/test-support";
import { actorIdentity, type TypedActor } from "@/lib/actors/identity";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const renders = renderCounter();

await mock.module("@/components/agents/agent-avatar", () => ({
  AgentAvatarView: ({
    avatar,
    mood,
    size,
  }: {
    avatar: string | null;
    mood?: Mood;
    size?: string;
  }) => {
    renders.hit("agent");
    return (
      <span
        data-testid="agent-avatar"
        data-avatar={avatar ?? ""}
        data-mood={mood ?? ""}
        data-size={size ?? ""}
      />
    );
  },
}));

await mock.module("@/components/people/person-avatar", () => ({
  PersonAvatar: ({
    name,
    image,
    size,
    presence,
  }: {
    name?: string;
    image?: string | null;
    size?: string;
    presence?: PresenceState | "unknown";
  }) => {
    renders.hit("person");
    return (
      <span
        data-testid="person-avatar"
        data-name={name ?? ""}
        data-image={image ?? ""}
        data-size={size ?? ""}
        data-presence={presence ?? ""}
      />
    );
  },
}));

const { ActorAvatar } = await import("@/components/people/actor-avatar");
const { ActorAvatarStack } = await import("@/components/people/actor-avatar-stack");

afterEach(() => {
  cleanup();
  renders.reset();
});

test("ActorAvatar skips re-renders for fresh inline actor objects and updates when fields change", () => {
  function Harness({
    tick,
    person,
    agent,
    mood,
    presence,
  }: {
    tick: number;
    person: TypedActor;
    agent: TypedActor;
    mood?: Mood;
    presence?: PresenceState | "unknown";
  }) {
    return (
      <div data-tick={tick}>
        <ActorAvatar actor={actorIdentity(person)} presence={presence} />
        <ActorAvatar actor={actorIdentity(agent)} mood={mood} />
      </div>
    );
  }

  const person: TypedActor = { type: "human", name: "Ada Lovelace", image: "/ada.png" };
  const agent: TypedActor = { type: "agent", name: "Helper", avatar: "100000", provider: null };

  const view = render(
    <Harness tick={0} person={person} agent={agent} mood="happy" presence="active" />,
  );
  expect(renders.counts()).toEqual({ person: 1, agent: 1 });

  renders.reset();
  act(() =>
    view.rerender(
      <Harness
        tick={1}
        person={{ ...person }}
        agent={{ ...agent }}
        mood="happy"
        presence="active"
      />,
    ),
  );
  expect(renders.total()).toBe(0);

  renders.reset();
  act(() =>
    view.rerender(
      <Harness
        tick={2}
        person={{ ...person, name: "Grace Hopper" }}
        agent={{ ...agent }}
        mood="happy"
        presence="active"
      />,
    ),
  );
  expect(renders.counts()).toEqual({ person: 1 });
  expect(view.getByTestId("person-avatar").getAttribute("data-name")).toBe("Grace Hopper");

  renders.reset();
  act(() =>
    view.rerender(
      <Harness
        tick={3}
        person={{ ...person, name: "Grace Hopper" }}
        agent={{ ...agent, avatar: "110000" }}
        mood="working"
        presence="away"
      />,
    ),
  );
  expect(renders.counts()).toEqual({ person: 1, agent: 1 });
  expect(view.getByTestId("person-avatar").getAttribute("data-presence")).toBe("away");
  expect(view.getByTestId("agent-avatar").getAttribute("data-avatar")).toBe("110000");
  expect(view.getByTestId("agent-avatar").getAttribute("data-mood")).toBe("working");
});

test("ActorAvatarStack skips re-renders for fresh mapped arrays and updates on visible or count changes", () => {
  function StackHarness({
    tick,
    items,
  }: {
    tick: number;
    items: readonly (TypedActor & { id: string })[];
  }) {
    return (
      <div data-tick={tick}>
        <ActorAvatarStack
          size="sm"
          actors={items.map((item) => ({ key: item.id, actor: actorIdentity(item) }))}
        />
      </div>
    );
  }

  const base: (TypedActor & { id: string })[] = [
    { id: "1", type: "human", name: "Ada", image: null },
    { id: "2", type: "agent", name: "Helper", avatar: "100000" },
    { id: "3", type: "human", name: "Grace", image: "/grace.png" },
    { id: "4", type: "human", name: "Alan", image: null },
    { id: "5", type: "human", name: "Linus", image: null },
  ];

  const view = render(<StackHarness tick={0} items={base} />);
  expect(renders.counts()).toEqual({ person: 2, agent: 1 });
  expect(view.getByText("+2")).toBeDefined();

  // Fresh array with identical visible items skips stack + avatar re-renders.
  renders.reset();
  act(() => view.rerender(<StackHarness tick={1} items={base.map((item) => ({ ...item }))} />));
  expect(renders.total()).toBe(0);

  // Changing an item hidden behind the +N badge does not re-render the stack.
  renders.reset();
  act(() =>
    view.rerender(
      <StackHarness
        tick={2}
        items={base.map((item) => (item.id === "5" ? { ...item, name: "Changed" } : { ...item }))}
      />,
    ),
  );
  expect(renders.total()).toBe(0);

  // Changing a visible actor updates only that avatar.
  renders.reset();
  act(() =>
    view.rerender(
      <StackHarness
        tick={3}
        items={base.map((item) => (item.id === "2" ? { ...item, avatar: "110000" } : { ...item }))}
      />,
    ),
  );
  expect(renders.counts()).toEqual({ agent: 1 });
  expect(view.getByTestId("agent-avatar").getAttribute("data-avatar")).toBe("110000");

  // Adding a 6th item updates the overflow counter from +2 to +3 without re-rendering unchanged avatars.
  renders.reset();
  act(() =>
    view.rerender(
      <StackHarness
        tick={4}
        items={[...base, { id: "6", type: "human", name: "Margaret", image: null }]}
      />,
    ),
  );
  expect(view.getByText("+3")).toBeDefined();
});
