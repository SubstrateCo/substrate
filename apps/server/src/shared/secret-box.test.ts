import { rejection } from "../../../../packages/database/src/testing/rejection";
import { createSecretBox, serverSecretBox } from "./secret-box";
import { expect, test } from "bun:test";

const first = "first-secret-with-at-least-32-characters";
const second = "second-secret-with-at-least-32-characters";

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
