import "@/components/test-support";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const avatars = { ...(await import("@substrate/agent-avatars")) };
await mock.module("@substrate/agent-avatars", () => ({
  ...avatars,
  AgentAvatar: ({ size }: { size: number }) => (
    <svg width={size} height={size} data-testid="agent-renderer" />
  ),
}));

const { HeaderActivity } = await import("./header-activity");
const { AgentAvatarView } = await import("@/components/agents/agent-avatar");

afterEach(cleanup);

test.each([false, true])(
  "title-bar agent rendering fits the compact header without resizing other avatars (queued=%s)",
  (queued) => {
    const agents = [
      { id: "agent", name: "Coder", avatar: "100000", mood: null, status: "Working", queued },
    ];
    const view = render(
      <>
        <HeaderActivity agents={agents} />
        <AgentAvatarView avatar="100000" />
      </>,
    );
    const sizes = () =>
      view.getAllByTestId("agent-renderer").map((node) => Number(node.getAttribute("width")));
    expect(sizes()).toEqual([34, 34]);

    view.rerender(
      <>
        <HeaderActivity agents={agents} surface="rail" />
        <AgentAvatarView avatar="100000" />
      </>,
    );
    expect(sizes()).toEqual([32, 34]);

    view.rerender(
      <>
        <HeaderActivity agents={agents} />
        <AgentAvatarView avatar="100000" />
      </>,
    );
    expect(sizes()).toEqual([34, 34]);
  },
);
