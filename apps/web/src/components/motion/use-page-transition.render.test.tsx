import "@/components/test-support";
import type { PageTransition } from "./use-page-transition";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
const { usePageTransition } = await import("./use-page-transition");

const motions: {
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  cancel: ReturnType<typeof mock>;
  finish: () => void;
}[] = [];
const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
type TestAnimationState = {
  playState: "running" | "idle" | "finished";
  onfinish: (() => void) | null;
};

function Page(props: PageTransition) {
  const ref = usePageTransition<HTMLDivElement>(props);
  return (
    <div ref={ref} role="region" aria-label="Page content">
      {props.step}
    </div>
  );
}

beforeEach(() => {
  motions.length = 0;
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value(frames: Keyframe[], options: KeyframeAnimationOptions) {
      const state: TestAnimationState = {
        playState: "running",
        onfinish: null,
      };
      const cancel = mock(() => {
        state.playState = "idle";
      });
      const animation = Object.assign(state, { cancel });
      motions.push({
        frames,
        options,
        cancel,
        finish: () => {
          state.playState = "finished";
          state.onfinish?.();
        },
      });
      return animation;
    },
  });
});

afterEach(() => {
  cleanup();
  if (originalAnimate) Object.defineProperty(HTMLElement.prototype, "animate", originalAnimate);
  else Reflect.deleteProperty(HTMLElement.prototype, "animate");
  mock.restore();
});

test("page transitions distinguish deliberate next and previous paging from initial content", () => {
  const view = render(<Page step={0} direction={1} animated={false} active />);
  expect(motions).toHaveLength(0);
  view.rerender(<Page step={1} direction={1} animated active />);
  expect(motions[0]?.frames).toEqual([
    { opacity: 0, transform: "translateX(8px)" },
    { opacity: 1, transform: "translateX(0px)" },
  ]);
  expect(motions[0]?.options.duration).toBe(180);
  motions[0]?.finish();
  view.rerender(<Page step={0} direction={-1} animated active />);
  expect(motions[1]?.frames[0]?.transform).toBe("translateX(-8px)");
});

test("a page transition retargets an interrupted next or back from its visible pose", () => {
  const view = render(<Page step={0} direction={1} animated={false} active />);
  view.rerender(<Page step={1} direction={1} animated active />);
  const node = view.getByRole("region", { name: "Page content" });
  node.style.opacity = "0.6";
  node.style.transform = "matrix(1, 0, 0, 1, 4, 0)";
  view.rerender(<Page step={0} direction={-1} animated active />);
  expect(motions[0]?.cancel).toHaveBeenCalledTimes(1);
  expect(motions[1]?.frames[0]).toEqual({
    opacity: "0.6",
    transform: "matrix(1, 0, 0, 1, 4, 0)",
  });
});

test("keyboard page transitions and closing cancel movement without delaying the new page", () => {
  const view = render(<Page step={0} direction={1} animated={false} active />);
  view.rerender(<Page step={1} direction={1} animated active />);
  view.rerender(<Page step={0} direction={-1} animated={false} active />);
  expect(motions).toHaveLength(1);
  expect(motions[0]?.cancel).toHaveBeenCalledTimes(1);
  expect(view.getByRole("region", { name: "Page content" }).textContent).toBe("0");
  view.rerender(<Page step={1} direction={1} animated active />);
  view.rerender(<Page step={1} direction={1} animated active={false} />);
  expect(motions[1]?.cancel).toHaveBeenCalledTimes(1);
  expect(motions).toHaveLength(2);
});

test("reduced-motion page transitions retain a short fade but request no movement", () => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  spyOn(window, "matchMedia").mockReturnValue(
    Object.defineProperty(media, "matches", { value: true }),
  );
  const view = render(<Page step={0} direction={1} animated={false} active />);
  view.rerender(<Page step={1} direction={1} animated active />);
  expect(motions[0]?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  expect(motions[0]?.options.duration).toBe(100);
});
