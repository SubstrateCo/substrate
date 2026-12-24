import "@/components/test-support";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

const { Tag } = await import("@/components/feedback/badges/tag");
const { SkeletonPropertyRows } = await import("@/components/feedback/states/skeleton-text");
const { Spinner } = await import("@/components/ui/spinner");
const { Skeleton } = await import("@/components/ui/skeleton");
const { MessageSkeletons } = await import("@/components/messaging/messages/message-loading");

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "visibilityState");
  mock.restore();
});

test("history rows and a thumbnail retain all 13 placeholders but request zero pulses on blur", async () => {
  const focus = spyOn(document, "hasFocus").mockReturnValue(true);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  const view = render(
    <>
      <MessageSkeletons count={3} />
      <Skeleton />
    </>,
  );
  const pulses = () =>
    view.container.querySelectorAll('[data-slot="skeleton"][class*="animate-pulse"]').length;
  expect(pulses()).toBe(13);
  focus.mockReturnValue(false);
  await act(async () => window.dispatchEvent(new Event("blur")));
  expect(pulses()).toBe(0);
  expect(view.container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(13);
  focus.mockReturnValue(true);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(pulses()).toBe(13);
});

test("12 decorative pulses request no animation while blurred and resume without losing indicators", async () => {
  const focus = spyOn(document, "hasFocus").mockReturnValue(true);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  const view = render(
    <>
      <SkeletonPropertyRows count={3} />
      {Array.from({ length: 6 }, (_, index) => (
        <Tag key={index} tone="working">
          Working {index}
        </Tag>
      ))}
      <Spinner />
    </>,
  );
  // Count animation requests on the selected decorations, not unrelated useful spinners.
  const pulses = () => view.container.querySelectorAll(".motion-safe\\:animate-pulse").length;
  const indicators = () => view.container.querySelectorAll('[data-slot="skeleton"]').length;
  expect(pulses()).toBe(12);
  focus.mockReturnValue(false);
  await act(async () => window.dispatchEvent(new Event("blur")));
  expect(pulses()).toBe(0);
  expect(indicators()).toBe(6);
  expect(view.container.querySelectorAll(".rounded-full.bg-primary")).toHaveLength(6);
  expect(view.getAllByText(/^Working /)).toHaveLength(6);
  expect(view.container.querySelectorAll(".animate-spin")).toHaveLength(1);

  view.rerender(
    <>
      <SkeletonPropertyRows count={3} />
      <Tag tone="working">New work</Tag>
    </>,
  );
  expect(pulses()).toBe(0);
  expect(view.getByText("New work")).toBeTruthy();
  focus.mockReturnValue(true);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(pulses()).toBe(7);
  view.unmount();
  focus.mockRestore();
});

test("hidden placeholders stay static even on focus and new mounts resume only when visible", async () => {
  const focus = spyOn(document, "hasFocus").mockReturnValue(true);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  const view = render(<SkeletonPropertyRows count={6} />);
  const pulses = () => view.container.querySelectorAll(".motion-safe\\:animate-pulse").length;
  expect(pulses()).toBe(0);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(pulses()).toBe(0);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(pulses()).toBe(12);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(pulses()).toBe(0);
  view.unmount();
  focus.mockRestore();
});
