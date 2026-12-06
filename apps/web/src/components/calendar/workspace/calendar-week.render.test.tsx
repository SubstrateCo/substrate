import { isCompiled, renderCounter } from "@/components/test-support";
import { act, render } from "@testing-library/react";
import { expect, jest, mock, test } from "bun:test";

const renders = renderCounter();
// The week reads the phone layout query once per render; the now line does not.
const media = { ...(await import("@/hooks/use-media-query")) };
const { useMediaQuery } = media;
await mock.module("@/hooks/use-media-query", () => ({
  ...media,
  useMediaQuery: (query: string) => {
    renders.hit("week");
    return useMediaQuery(query);
  },
}));
const { CalendarWeek } = await import("./calendar-week");

test("the week is the compiled production component", () => {
  expect(isCompiled(CalendarWeek)).toBe(true);
});

test("a minute moves the now line and does not render the week", async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 7, 10, 0));
  const monday = new Date(2026, 11, 7);
  const days = Array.from({ length: 7 }, (_, index) => new Date(2026, 11, 7 + index));
  const view = render(
    <CalendarWeek
      days={days}
      events={[]}
      now={monday.getTime() + 10 * 3_600_000}
      eventLink={() => ({ to: "/calendar" })}
    />,
  );
  const line = () =>
    view.container
      .querySelector<HTMLElement>("[style*='--now-top']")
      ?.style.getPropertyValue("--now-top");
  const before = line();
  renders.reset();
  await act(async () => {
    jest.advanceTimersByTime(60_000);
  });
  expect(line()).not.toBe(before);
  expect(renders.total()).toBe(0);
  view.unmount();
  jest.useRealTimers();
});
