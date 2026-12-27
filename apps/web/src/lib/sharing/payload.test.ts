import { incomingShareBody, readShareRequest } from "./payload";
import { expect, test } from "bun:test";

test("receives Android URLs in text without repeating the URL field", () => {
  expect(
    incomingShareBody(
      new URLSearchParams({
        title: "An article",
        text: "https://example.com/article",
        url: "https://example.com/article",
      }),
    ),
  ).toBe("An article\n\nhttps://example.com/article");
});

test("rejects empty, oversized and unsafe URL shares instead of silently truncating", () => {
  const invalid: Record<string, string>[] = [
    { text: "   " },
    { text: "x".repeat(20_001) },
    { url: "javascript:alert(1)" },
    { url: "file:///private.txt" },
  ];
  for (const values of invalid) {
    expect(() => incomingShareBody(new URLSearchParams(values))).toThrow();
  }
});

test("bounds the encoded request before parsing private shared content", async () => {
  const request = new Request("https://substrate.test/share/receive", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `text=caption&ignored=${"x".repeat(200_001)}`,
  });
  expect(await readShareRequest(request).catch((error: Error) => error)).toMatchObject({
    message: "The shared content is too large.",
  });
});

test("rejects unexpected file fields instead of sending just the caption", async () => {
  const form = new FormData();
  form.set("text", "A caption");
  form.set("file", new Blob(["private"]), "private.txt");
  const result = await readShareRequest(
    new Request("https://substrate.test/share/receive", {
      method: "POST",
      body: form,
    }),
  ).catch((error: Error) => error);
  expect(result).toBeInstanceOf(Error);
});

test("rejects a whole share instead of dropping excess attachments", async () => {
  const form = new FormData();
  for (let i = 0; i < 11; i++)
    form.append("files", new File(["x"], `${i}.txt`, { type: "text/plain" }));
  const request = new Request("https://substrate.test/share/receive", {
    method: "POST",
    body: form,
  });
  expect(await readShareRequest(request).catch((error: Error) => error)).toMatchObject({
    message: expect.stringContaining("10 files"),
  });
});
