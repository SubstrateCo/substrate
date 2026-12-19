import { rejection } from "../../../../packages/database/src/testing/rejection";
import { createSecretBox, serverSecretBox } from "./secret-box";
import { expect, test } from "bun:test";

const first = "first-secret-with-at-least-32-characters";
const second = "second-secret-with-at-least-32-characters";

test("a sealed value opens to the same text, never shows it, and differs each time", async () => {
  const box = serverSecretBox(first);
  const sealed = await box.seal("grok-sender-key-123");
  expect(sealed).toStartWith("$ba$1$");
  expect(sealed).not.toContain("grok-sender-key-123");
  expect(await box.seal("grok-sender-key-123")).not.toBe(sealed);
  expect(await box.open(sealed)).toBe("grok-sender-key-123");
});

test("a changed value does not open", async () => {
  const box = serverSecretBox(first);
  const sealed = await box.seal("grok-sender-key-123");
  const last = sealed.at(-1) === "0" ? "1" : "0";
  expect(await rejection(box.open(`${sealed.slice(0, -1)}${last}`))).toBeInstanceOf(Error);
});

test("a value sealed with another secret, or an unknown version, does not open", async () => {
  const sealed = await serverSecretBox(first).seal("grok-sender-key-123");
  expect(await rejection(serverSecretBox(second).open(sealed))).toBeInstanceOf(Error);
  const unknown = await rejection(createSecretBox(new Map([[2, first]]), 2).open(sealed));
  expect(unknown.message).toContain("version 1");
});

test("after a rotation, values sealed with the old secret still open and new ones use the new", async () => {
  const old = await serverSecretBox(first).seal("grok-sender-key-123");
  const rotated = createSecretBox(
    new Map([
      [1, first],
      [2, second],
    ]),
    2,
  );
  expect(await rotated.open(old)).toBe("grok-sender-key-123");
  const fresh = await rotated.seal("grok-sender-key-456");
  expect(fresh).toStartWith("$ba$2$");
  expect(await rejection(serverSecretBox(first).open(fresh))).toBeInstanceOf(Error);
});

test("a box without its current secret is refused at start", () => {
  expect(() => createSecretBox(new Map([[1, first]]), 2)).toThrow("Secret version 2");
});
