import "@/components/test-support";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

const { useLivePresenceMotion } = await import("./use-live-presence-motion");
const { Button } = await import("@/components/ui/button");
const { HeaderActivity } = await import("@/components/agent-work/conversation/header-activity");

const motions: {
  node: HTMLElement;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  finish: () => void;
  cancel: ReturnType<typeof mock>;
}[] = [];
const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");

function Activity({ count }: { count: number }) {
  const ref = useLivePresenceMotion();
  return <div>{count > 0 && <Button ref={ref}>{count} agents</Button>}</div>;
}

beforeEach(() => {
  motions.length = 0;
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value(frames: Keyframe[], options: KeyframeAnimationOptions) {
      const { promise, resolve } = Promise.withResolvers<void>();
      const cancel = mock(() => resolve());
      motions.push({ node: this, frames, options, finish: resolve, cancel });
      return { finished: promise, cancel };
    },
  });
});

afterEach(() => {
  cleanup();
  if (originalAnimate) Object.defineProperty(HTMLElement.prototype, "animate", originalAnimate);
  else Reflect.deleteProperty(HTMLElement.prototype, "animate");
  mock.restore();
});

test("only live first-agent and last-agent changes fade, not initial content or counts", async () => {
  const view = render(<Activity count={1} />);
  view.rerender(<Activity count={2} />);
  expect(motions).toHaveLength(0);
  view.rerender(<Activity count={0} />);
  const exit = motions[0]!;
  expect(view.queryByRole("button")).toBeNull();
  expect(exit.node.inert).toBe(true);
  expect(exit.node.getAttribute("aria-hidden")).toBe("true");
  expect(exit.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  expect(exit.options.duration).toBe(100);
  await act(async () => exit.finish());
  expect(exit.node.isConnected).toBe(false);
  view.rerender(<Activity count={1} />);
  expect(motions[1]!.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  expect(motions[1]!.options.duration).toBe(150);
});

test("a restart cancels the outgoing ghost without hiding the new control", async () => {
  const view = render(<Activity count={1} />);
  view.rerender(<Activity count={0} />);
  const exit = motions[0]!;
  view.rerender(<Activity count={1} />);
  await act(async () => exit.finish());
  expect(exit.cancel).toHaveBeenCalledTimes(1);
  expect(exit.node.isConnected).toBe(false);
  expect(view.getByRole("button", { name: "1 agents" }).inert).toBe(false);
  view.unmount();
  expect(motions[1]!.cancel).toHaveBeenCalledTimes(1);
});

test("reduced motion keeps a gentle opacity-only live entrance", () => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  spyOn(window, "matchMedia").mockReturnValue(
    Object.defineProperty(media, "matches", { value: true }),
  );
  const view = render(<Activity count={0} />);
  view.rerender(<Activity count={1} />);
  expect(motions[0]!.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  expect(motions[0]!.options.duration).toBe(100);
});

test("the last agent closes its pinned activity popover and a restart stays closed", async () => {
  const agents = [{ id: "agent", name: "Coder", avatar: null, mood: null, status: "Working" }];
  const view = render(<HeaderActivity agents={agents} />);
  await act(async () => fireEvent.click(view.getByRole("button", { name: "1 working" })));
  expect(view.getByRole("dialog", { name: "Agents working" })).toBeTruthy();
  view.rerender(<HeaderActivity agents={[]} />);
  expect(view.queryByRole("button", { name: "1 working" })).toBeNull();
  expect(view.queryByRole("dialog", { name: "Agents working" })).toBeNull();
  view.rerender(<HeaderActivity agents={agents} />);
  expect(view.getByRole("button", { name: "1 working" }).getAttribute("aria-expanded")).toBe(
    "false",
  );
  expect(view.queryByRole("dialog", { name: "Agents working" })).toBeNull();
});
