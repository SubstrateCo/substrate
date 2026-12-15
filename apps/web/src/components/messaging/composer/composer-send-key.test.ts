import { composerSendKey } from "./composer-send-key";
import { expect, test } from "bun:test";

const enter = {
  key: "Enter",
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  isComposing: false,
};

test("touch Return adds a line, but external keyboard shortcuts can send", () => {
  expect(composerSendKey(enter, true)).toBe(false);
  expect(composerSendKey({ ...enter, ctrlKey: true }, true)).toBe(true);
  expect(composerSendKey({ ...enter, metaKey: true }, true)).toBe(true);
  expect(composerSendKey(enter, false)).toBe(true);
});

test("composition and modified newlines never submit a draft", () => {
  for (const coarse of [false, true]) {
    expect(composerSendKey({ ...enter, isComposing: true, ctrlKey: true }, coarse)).toBe(false);
    expect(composerSendKey({ ...enter, shiftKey: true }, coarse)).toBe(false);
    expect(composerSendKey({ ...enter, altKey: true }, coarse)).toBe(false);
  }
});
