import { nextChange } from "./use-change-clock";
import { expect, test } from "bun:test";

const at = (hours: number, minutes = 0) => new Date(2026, 11, 7, hours, minutes).getTime();

/** Every time the clock moves during one day, starting at midnight. */
function ticks(ends: number[]) {
  const moves: number[] = [];
  for (let now = at(0); now < at(24); now = nextChange(now, ends)) moves.push(now);
  return moves;
}

test("an open calendar day with 8 meetings renders the grid 25 times, not 1,440", () => {
  // Eight 30-minute meetings that end at 10:30, 11:30, ... 17:30. A minute clock moved 1,440 times.
  const ends = Array.from({ length: 8 }, (_, index) => at(10 + index, 30));
  const moves = ticks(ends);
  expect(moves).toHaveLength(25);
  for (const end of ends) expect(moves).toContain(end);
});

test("without events the clock moves hourly as a backstop and at midnight", () => {
  expect(ticks([])).toHaveLength(24);
  expect(nextChange(at(23, 30), [])).toBe(new Date(2026, 11, 8).getTime());
  expect(nextChange(at(9), [at(9), at(8)])).toBe(at(10));
  expect(nextChange(at(9), [at(9, 15)])).toBe(at(9, 15));
});
