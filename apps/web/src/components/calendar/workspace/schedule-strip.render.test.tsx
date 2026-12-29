import "@/components/test-support";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { ScheduleStrip } = await import("./schedule-strip");
afterEach(cleanup);

test("the schedule shifts weeks only for horizontal swipes", () => {
  const days = Array.from({ length: 7 }, (_, i) => new Date(2026, 0, 5 + i));
  const anchor = days[0]!;
  const shift = mock((_direction: number) => {});
  const view = render(
    <ScheduleStrip
      days={days}
      anchor={anchor}
      now={anchor.getTime()}
      events={[]}
      pick={() => {}}
      shift={shift}
    />,
  );
  const strip = view.getByRole("group", { name: "Week days" });
  const swipe = (clientX: number, clientY: number) => {
    fireEvent.touchStart(strip, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(strip, { changedTouches: [{ clientX, clientY }] });
  };
  swipe(40, 220);
  expect(shift).not.toHaveBeenCalled();
  swipe(40, 110);
  expect(shift).toHaveBeenCalledWith(1);
});
