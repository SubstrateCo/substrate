import "@/components/test-support";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, jest, test } from "bun:test";

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

const { CallDuration } = await import("./call-duration");

test("chat hides live duration, then shows the stored total when the call ends", async () => {
  jest.useFakeTimers();
  const started = Date.now() - 59_000;
  const startedAt = new Date(started).toISOString();
  const view = render(<CallDuration startedAt={startedAt} endedAt={null} />);
  expect(view.container.textContent).toBe("");
  await act(() => jest.advanceTimersByTime(2000));
  expect(view.container.textContent).toBe("");

  // An end update can arrive late. Use its timestamp, not the clock at receipt.
  view.rerender(
    <CallDuration startedAt={startedAt} endedAt={new Date(started + 60_000).toISOString()} />,
  );
  expect(view.getByText("· Lasted 1m 00s")).toBeTruthy();
  await act(() => jest.advanceTimersByTime(10_000));
  expect(view.getByText("· Lasted 1m 00s")).toBeTruthy();
});

test("reopening an ended call shows its stored total, including hours", () => {
  const view = render(
    <CallDuration startedAt="2026-12-09T09:00:00Z" endedAt="2026-12-09T10:24:08Z" />,
  );
  expect(view.getByText("· Lasted 1h 24m 08s")).toBeTruthy();
});
