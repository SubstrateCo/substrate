import "@/components/test-support";
import { appProviders } from "@/components/test-support";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, jest, test } from "bun:test";

const { MeetingTimer } = await import("./meeting-timer");
const wrapper = await appProviders();

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

test("unlimited meetings show only elapsed time and keep it current", async () => {
  jest.useFakeTimers();
  const startedAt = new Date(Date.now() - 59_000).toISOString();
  const view = render(<MeetingTimer startedAt={startedAt} onAddTime={() => {}} />);
  expect(view.getByLabelText("Meeting timer").textContent).toBe("59s elapsed");
  await act(() => jest.advanceTimersByTime(2000));
  expect(view.getByLabelText("Meeting timer").textContent).toBe("1m 01s elapsed");
});

test("limited meetings show only remaining time and retain the final-minute warning", async () => {
  jest.useFakeTimers();
  const now = Date.now();
  const extensions: number[] = [];
  const view = render(
    <MeetingTimer
      startedAt={new Date(now - 159_000).toISOString()}
      endsAt={new Date(now + 61_000).toISOString()}
      onAddTime={(minutes) => extensions.push(minutes)}
    />,
    { wrapper },
  );
  expect(view.getByLabelText("Meeting timer").textContent).toBe("1m 01s left");
  expect(view.getByTitle(/2m 39s elapsed/)).toBeTruthy();
  await act(() => jest.advanceTimersByTime(2000));
  expect(view.getByText("Ends in 59s")).toBeTruthy();
  expect(view.getByRole("alert").textContent).toBe(
    "This call ends for everyone in less than one minute.",
  );
  expect(view.queryByText(/elapsed/)).toBeNull();
  fireEvent.keyDown(view.getByRole("button", { name: "Add time" }), { key: "ArrowDown" });
  await act(async () => jest.advanceTimersByTime(0));
  fireEvent.click(view.getByRole("menuitem", { name: "5 minutes" }));
  expect(extensions).toEqual([5]);
});
