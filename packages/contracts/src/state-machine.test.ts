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

test.each([
  {
    name: "unknown terminal state",
    terminal: ["missing"] as const,
    event: { from: ["open"], to: "broken" },
    error: "Unknown terminal state: missing",
  },
  {
    name: "unknown destination state",
    terminal: ["broken"] as const,
    event: { from: ["open"], to: "missing" },
    error: "Event close moves to an unknown state.",
  },
  {
    name: "unknown source state",
    terminal: ["broken"] as const,
    event: { from: ["missing"], to: "open" },
    error: "Event close fires from missing, which is unknown or terminal.",
  },
  {
    name: "terminal source state",
    terminal: ["broken"] as const,
    event: { from: ["broken"], to: "open" },
    error: "Event close fires from broken, which is unknown or terminal.",
  },
])("rejects an invalid machine definition: $name", ({ terminal, event, error }) => {
  // Widen the state names to exercise runtime guards, not the type-level checks.
  const states: string[] = ["open", "broken"];
  expect(() => defineMachine({ states, terminal, events: { close: event } })).toThrow(error);
});
