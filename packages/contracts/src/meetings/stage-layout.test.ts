import { meetingFilmstrip, meetingGridLayout } from "./stage-layout.ts";
import { expect, test } from "bun:test";

test("a portrait phone stage stacks two people and puts four in two columns", () => {
  const phone = { width: 366, height: 560, gap: 12 };
  expect(meetingGridLayout(1, phone).columns).toBe(1);
  expect(meetingGridLayout(2, phone).columns).toBe(1);
  expect(meetingGridLayout(4, phone).columns).toBe(2);
});

test("a wide stage puts two people side by side, and the grid fits inside the stage", () => {
  const desktop = { width: 1200, height: 600, gap: 12 };
  const layout = meetingGridLayout(2, desktop);
  expect(layout.columns).toBe(2);
  expect(layout.width).toBeLessThanOrEqual(desktop.width);
  expect(layout.height).toBeLessThanOrEqual(desktop.height);
});

test("an unmeasured stage has no tiles yet", () => {
  expect(meetingGridLayout(3, { width: 0, height: 0, gap: 0 }).tileWidth).toBe(0);
});

test("the filmstrip takes a quarter of the stage, at most 128", () => {
  expect(meetingFilmstrip(400).height).toBe(100);
  expect(meetingFilmstrip(1000).height).toBe(128);
});
