import "@/components/test-support";
import { useAgentRailMotion, useDecisionFade } from "./deck-motion";
import { Button } from "@/components/ui/button";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

type Motion = {
  node: HTMLElement;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  cancel: ReturnType<typeof mock>;
};
let motions: Motion[] = [];
const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
const originalTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");

function Deck({ ids, done = false }: { ids: string[]; done?: boolean }) {
  const rail = useAgentRailMotion(ids);
  const receipt = useDecisionFade(done);
  return (
    <>
      <ul ref={rail}>
        {ids.map((id) => (
          <li key={id} data-id={id}>
            {id}
          </li>
        ))}
      </ul>
      {done && <span ref={receipt}>Done</span>}
      <Button>Next</Button>
    </>
  );
}

beforeEach(() => {
  motions = [];
  Object.defineProperty(HTMLElement.prototype, "offsetTop", {
    configurable: true,
    get() {
      return [...this.parentElement.children].indexOf(this) * 48;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value(frames: Keyframe[], options: KeyframeAnimationOptions) {
      const { promise, resolve } = Promise.withResolvers<void>();
      const cancel = mock(() => resolve());
      motions.push({ node: this, frames, options, cancel });
      return { finished: promise, cancel };
    },
  });
});

afterEach(() => {
  cleanup();
  for (const [key, descriptor] of [
    ["animate", originalAnimate],
    ["offsetTop", originalTop],
  ] as const) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, key, descriptor);
    else Reflect.deleteProperty(HTMLElement.prototype, key);
  }
  mock.restore();
});

test("deck resolution fades only its receipt and does not replay it on count updates", () => {
  const view = render(<Deck ids={["atlas", "scout"]} />);
  expect(motions).toHaveLength(0);
  view.rerender(<Deck ids={["atlas", "scout"]} done />);
  expect(
    motions.map(({ node, frames, options }) => ({
      text: node.textContent,
      frames,
      duration: options.duration,
    })),
  ).toEqual([
    {
      text: "Done",
      frames: [{ opacity: 0 }, { opacity: 1 }],
      duration: 150,
    },
  ]);
  expect(view.getByRole("button", { name: "Next" }).hasAttribute("disabled")).toBe(false);
  view.rerender(<Deck ids={["atlas", "scout"]} done />);
  expect(motions).toHaveLength(1);
});

test("rail membership changes retarget survivors without animating new agents or unchanged renders", () => {
  const view = render(<Deck ids={["atlas", "nova", "scout"]} />);
  view.rerender(<Deck ids={["nova", "scout"]} />);
  expect(
    motions.map(({ node, frames, options }) => ({
      id: node.dataset.id,
      frames,
      duration: options.duration,
    })),
  ).toEqual(
    ["nova", "scout"].map((id) => ({
      id,
      frames: [{ translate: "0 48px" }, { translate: "0 0" }],
      duration: 150,
    })),
  );
  const moving = motions[1]!;
  moving.node.style.translate = "0 20px";
  view.rerender(<Deck ids={["scout", "new"]} />);
  expect(moving.cancel).toHaveBeenCalledTimes(1);
  expect(motions.at(-1)?.frames).toEqual([{ translate: "0 68px" }, { translate: "0 0" }]);
  expect(motions.some(({ node }) => node.dataset.id === "new")).toBe(false);
  view.rerender(<Deck ids={["scout", "new"]} />);
  expect(motions).toHaveLength(3);
  view.unmount();
  expect(motions.at(-1)?.cancel).toHaveBeenCalledTimes(1);
});

test("reduced motion updates rail positions immediately and gives the receipt a short opacity fade", () => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  spyOn(window, "matchMedia").mockReturnValue(
    Object.defineProperty(media, "matches", { value: true }),
  );
  const view = render(<Deck ids={["atlas", "scout"]} />);
  view.rerender(<Deck ids={["scout"]} done />);
  expect(
    motions.map(({ node, frames, options }) => ({
      text: node.textContent,
      frames,
      duration: options.duration,
    })),
  ).toEqual([
    {
      text: "Done",
      frames: [{ opacity: 0 }, { opacity: 1 }],
      duration: 80,
    },
  ]);
});
