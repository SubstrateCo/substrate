import { canSendMessage, messageMaxLength } from "./use-composer-send";
import { expect, test } from "bun:test";

test("message content allows attachment-only sends but refuses empty and unchanged edits", () => {
  expect(canSendMessage(" \n ", false)).toBe(false);
  expect(canSendMessage(" \n ", true)).toBe(true);
  expect(canSendMessage(" hello ", false)).toBe(true);
  expect(canSendMessage(" hello ", true, "hello")).toBe(false);
  expect(canSendMessage("new text", false, "old text")).toBe(true);
});

test("message content counts untrimmed text toward the send limit", () => {
  const text = "a".repeat(messageMaxLength);
  expect(canSendMessage(text, false)).toBe(true);
  expect(canSendMessage(`${text} `, false)).toBe(false);
  expect(canSendMessage(" ".repeat(messageMaxLength + 1), true)).toBe(false);
});
