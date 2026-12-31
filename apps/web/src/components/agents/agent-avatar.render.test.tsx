import { renderCounter } from "@/components/test-support";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const avatars = { ...(await import("@substrate/agent-avatars")) };
const avatarRenders = renderCounter();
let decodeCalls = 0;

await mock.module("@substrate/agent-avatars", () => ({
  ...avatars,
  decodeAvatarCode: (code: string) => {
    decodeCalls++;
    return avatars.decodeAvatarCode(code);
  },
  AgentAvatar: (props: { body: string; mood?: string; size?: number }) => {
    avatarRenders.hit(`${props.body}:${props.mood ?? "none"}`);
    return <span data-testid="agent-avatar-svg" data-body={props.body} data-mood={props.mood} />;
  },
}));

const { AgentAvatarView } = await import("./agent-avatar");

afterEach(() => {
  cleanup();
  avatarRenders.reset();
  decodeCalls = 0;
});

test("AgentAvatarView caches decodeAvatarCode across multiple instances and skips unchanged parent re-renders", () => {
  function List({ tick, mood }: { tick: number; mood?: "happy" | "working" }) {
    return (
      <div data-tick={tick}>
        {Array.from({ length: 10 }, (_, index) => (
          <AgentAvatarView key={index} avatar="100000" mood={mood} />
        ))}
      </div>
    );
  }

  const view = render(<List tick={0} mood="happy" />);
  expect(decodeCalls).toBe(1);
  expect(avatarRenders.total()).toBe(10);

  avatarRenders.reset();
  act(() => view.rerender(<List tick={1} mood="happy" />));
  expect(avatarRenders.total()).toBe(0);
  expect(decodeCalls).toBe(1);

  avatarRenders.reset();
  act(() => view.rerender(<List tick={2} mood="working" />));
  expect(avatarRenders.total()).toBe(10);
  expect(decodeCalls).toBe(1);
  expect(view.getAllByTestId("agent-avatar-svg")[0]?.getAttribute("data-mood")).toBe("working");
});

test("AgentAvatarView updates when the avatar code changes", () => {
  const view = render(<AgentAvatarView avatar="100000" />);
  expect(view.getByTestId("agent-avatar-svg").getAttribute("data-body")).toBe("circle");
  const initialDecodes = decodeCalls;

  act(() => view.rerender(<AgentAvatarView avatar="110000" />));
  expect(view.getByTestId("agent-avatar-svg").getAttribute("data-body")).toBe("squircle");
  expect(decodeCalls).toBe(initialDecodes + 1);
});
