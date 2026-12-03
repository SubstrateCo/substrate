import { conversationLabel } from "./conversations";
import { expect, test } from "bun:test";

test("only a public channel is written with a hash", () => {
  expect(conversationLabel({ kind: "channel", private: false, name: "launch" })).toBe("#launch");
  expect(conversationLabel({ kind: "channel", private: true, name: "Partner launch" })).toBe(
    "Partner launch",
  );
  expect(conversationLabel({ kind: "group", private: true, name: "Ada, Bob" })).toBe("Ada, Bob");
  expect(conversationLabel({ kind: "dm", name: "Ada" })).toBe("Ada");
});
