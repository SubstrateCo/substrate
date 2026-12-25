import { defineMachine } from "./state-machine.ts";
import { expect, test } from "bun:test";

const door = defineMachine({
  states: ["open", "closed", "locked", "broken"],
  terminal: ["broken"],
  events: {
    close: { from: ["open"], to: "closed" },
    lock: { from: ["closed"], to: "locked" },
    open: { from: ["closed", "locked"], to: "open" },
  },
});

test("an event moves only from the states it lists", () => {
  expect(door.next("open", "close")).toBe("closed");
  expect(door.next("locked", "open")).toBe("open");
  expect(door.next("open", "lock")).toBeNull();
  expect(door.canFire("closed", "lock")).toBe(true);
  expect(door.canFire("locked", "close")).toBe(false);
  expect(door.from("open")).toEqual(["closed", "locked"]);
});

test("a terminal state accepts no event", () => {
  for (const event of ["close", "lock", "open"] as const)
    expect(door.next("broken", event)).toBeNull();
});
