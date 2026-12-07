import { timelineFromPages } from "./message-rows";
import { expect, test } from "bun:test";

const message = (id: string) => ({ id });

test("older pages come first and overlapping rows appear once", () => {
  const latest = [message("3"), message("4")];
  const older = [message("1"), message("2"), message("3")];
  expect(timelineFromPages([latest, older]).map((row) => row.id)).toEqual(["1", "2", "3", "4"]);
});
