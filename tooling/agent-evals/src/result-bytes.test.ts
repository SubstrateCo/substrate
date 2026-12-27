import { resultBytes } from "./result-bytes.ts";
import { expect, test } from "bun:test";

test("recorded result size measures serialized UTF-8 bytes for success and error payloads", () => {
  expect(resultBytes({ success: true, data: { text: "é😀" } })).toBe(17);
  expect(resultBytes({ success: false, error: { code: "E", message: "é" } })).toBe(27);
  expect(resultBytes({ success: true, data: { text: "ok" } })).toBe(13);
});
