import { callLabel } from "./call-label";
import { expect, test } from "bun:test";

const place = {
  conversationId: "conversation",
  callId: "call",
  threadId: null,
  name: null,
  private: false,
  participants: [],
};

test("a call label names only what the viewer may know about the call", () => {
  expect(callLabel(null)).toBe("In a call");
  expect(callLabel({ ...place, kind: "channel", name: "planning" })).toBe("In a call in #planning");
  // A private channel's name is not a public #name.
  expect(callLabel({ ...place, kind: "channel", name: "board", private: true })).toBe(
    "In a call in board",
  );
  expect(callLabel({ ...place, kind: "dm" })).toBe("In a call");
  expect(callLabel({ ...place, kind: "group", participants: ["Ana", "Ben"] })).toBe(
    "In a call with Ana and Ben",
  );
  expect(callLabel({ ...place, kind: "group", participants: ["Ana", "Ben", "Cy", "Di"] })).toBe(
    "In a call with Ana, Ben and 2 more",
  );
});
