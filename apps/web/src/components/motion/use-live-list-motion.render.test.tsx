import "@/components/test-support";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

const { useLiveListMotion } = await import("./use-live-list-motion");
const { Button } = await import("@/components/ui/button");
const { HeaderActivity } = await import("../agent-work/conversation/header-activity");
const { WorkspaceAgentActivity } = await import("../agent-work/workspace-agent-activity");

type Motion = {
  node: HTMLElement;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  finish: () => void;
  cancel: ReturnType<typeof mock>;
};
let motions: Motion[] = [];
const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
const originalTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");

function List({ ids, text = "Working" }: { ids: string[]; text?: string }) {
  const list = useLiveListMotion(ids, { resize: true });
  return (
    <ul ref={list} tabIndex={-1}>
      {ids.map((id) => (
        <li key={id} data-id={id}>
          <Button>
            {id}: {text}
          </Button>
        </li>
      ))}
    </ul>
  );
}

beforeEach(() => {
  motions = [];
  Object.defineProperty(HTMLElement.prototype, "offsetTop", {
    configurable: true,
    get() {
      const siblings = [...(this.parentElement?.children ?? [])].filter(
        (node) => !(node instanceof HTMLElement && node.inert),
      );
      return siblings
        .slice(0, siblings.indexOf(this))
        .reduce(
          (height, node) => height + (node instanceof HTMLElement ? node.offsetHeight : 0),
          0,
        );
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      if (this.tagName !== "UL") {
        const nested = this.querySelector(":scope > ul");
        return nested instanceof HTMLElement ? nested.offsetHeight : 20;
      }
      return [...this.children].reduce(
        (height, node) =>
          height + (node instanceof HTMLElement && !node.inert ? node.offsetHeight : 0),
        0,
      );
    },
  });
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value(frames: Keyframe[], options: KeyframeAnimationOptions) {
      const { promise, resolve } = Promise.withResolvers<void>();
      const cancel = mock(() => resolve());
      const animation = { finished: promise, cancel };
      motions.push({ node: this, frames, options, finish: () => resolve(), cancel });
      return animation;
    },
  });
});

afterEach(() => {
  cleanup();
  for (const [key, descriptor] of [
    ["animate", originalAnimate],
    ["offsetTop", originalTop],
    ["offsetHeight", originalHeight],
  ] as const) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor);
    else Reflect.deleteProperty(HTMLElement.prototype, key);
  }
  mock.restore();
});

test("live insertions make room without replaying initial rows or animating status updates", () => {
  const view = render(<List ids={["a", "b"]} />);
  expect(motions).toHaveLength(0);
  view.rerender(<List ids={["a", "b"]} text="Reading" />);
  expect(motions).toHaveLength(0);
  view.rerender(<List ids={["a", "new", "b"]} />);
  expect(motions.find((motion) => motion.node.dataset.id === "new")?.frames).toEqual([
    { opacity: 0, translate: "0 4px" },
    { opacity: 1, translate: "0 0" },
  ]);
  expect(motions.find((motion) => motion.node.dataset.id === "b")?.frames).toEqual([
    { opacity: 1, translate: "0 -20px" },
    { opacity: 1, translate: "0 0" },
  ]);
  expect(motions.find((motion) => motion.node.tagName === "UL")?.frames).toEqual([
    { height: "40px" },
    { height: "60px" },
  ]);
});

test("finished rows fade as inert ghosts while survivors keep focus and close the gap", async () => {
  const view = render(<List ids={["a", "b"]} />);
  const survivor = view.getByRole("button", { name: "b: Working" });
  survivor.focus();
  view.rerender(<List ids={["b"]} />);
  expect(document.activeElement).toBe(survivor);
  const exit = motions.find((motion) => motion.node.inert)!;
  expect(exit.node.getAttribute("aria-hidden")).toBe("true");
  expect(exit.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  expect(motions.find((motion) => motion.node.dataset.id === "b")?.frames).toEqual([
    { opacity: 1, translate: "0 20px" },
    { opacity: 1, translate: "0 0" },
  ]);
  await act(async () => exit.finish());
  expect(exit.node.isConnected).toBe(false);
});

test("reduced motion fades live rows without sliding them or interpolating list height", () => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  spyOn(window, "matchMedia").mockReturnValue(
    Object.defineProperty(media, "matches", { value: true }),
  );
  const view = render(<List ids={["a", "b"]} />);
  view.rerender(<List ids={["b", "new"]} />);
  expect(motions.map(({ frames, options }) => ({ frames, duration: options.duration }))).toEqual([
    { frames: [{ opacity: 1 }, { opacity: 0 }], duration: 100 },
    { frames: [{ opacity: 0 }, { opacity: 1 }], duration: 100 },
  ]);
});

test("a new update retargets a moving row from its displayed position", () => {
  const view = render(<List ids={["a", "b"]} />);
  view.rerender(<List ids={["a", "first", "b"]} />);
  const moving = motions.find((motion) => motion.node.dataset.id === "b")!;
  moving.node.style.translate = "0 -12px";
  view.rerender(<List ids={["a", "first", "second", "b"]} />);
  expect(moving.cancel).toHaveBeenCalledTimes(1);
  expect(motions.filter((motion) => motion.node.dataset.id === "b").at(-1)?.frames).toEqual([
    { opacity: 1, translate: "0 -32px" },
    { opacity: 1, translate: "0 0" },
  ]);
});

test("a nested membership change resizes the dropdown even when owner groups stay the same", () => {
  function GroupedList({ ids }: { ids: string[] }) {
    const list = useLiveListMotion(["owner", "agents"], { resize: true, membership: ids });
    return (
      <ul ref={list}>
        <li>Owner</li>
        <li>
          <ul>
            {ids.map((id) => (
              <li key={id}>{id}</li>
            ))}
          </ul>
        </li>
      </ul>
    );
  }
  const view = render(<GroupedList ids={["a"]} />);
  view.rerender(<GroupedList ids={["a", "b"]} />);
  expect(motions.find((motion) => motion.node.tagName === "UL")?.frames).toEqual([
    { height: "40px" },
    { height: "60px" },
  ]);
});

test("the mixed activity menu preserves agent enter and exit easing inside an existing owner group", async () => {
  const owner = { userId: "owner", name: "Owner" };
  const own = {
    id: "own",
    name: "Own agent",
    avatar: null,
    mood: "working" as const,
    status: "Working",
    owner,
    row: <WorkspaceAgentActivity name="Own agent" avatar={null} runs={[]} status="Working" />,
  };
  const shared = {
    id: "shared",
    name: "Shared agent",
    avatar: null,
    mood: "working" as const,
    status: "Working",
    owner,
  };
  const view = render(<HeaderActivity agents={[own]} />);
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "1 working" }));
  });
  expect(motions).toHaveLength(0);
  view.rerender(<HeaderActivity agents={[own, shared]} />);
  expect(
    motions.some(
      ({ node, frames }) =>
        node.textContent === "Shared agentWorking" &&
        frames[0]?.opacity === 0 &&
        frames[1]?.opacity === 1,
    ),
  ).toBe(true);
  motions = [];
  view.rerender(<HeaderActivity agents={[own]} />);
  expect(
    motions.some(
      ({ node, frames }) =>
        node.inert &&
        node.textContent === "Shared agentWorking" &&
        frames[0]?.opacity === 1 &&
        frames[1]?.opacity === 0,
    ),
  ).toBe(true);
  expect(view.getByText("Own agent")).not.toBeNull();
});
