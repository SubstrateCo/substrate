import { groupLinks } from "./group-links";
import { expect, test } from "bun:test";

test("groups by first-seen domain without changing authored order within a domain", () => {
  const hrefs = [
    "https://www.example.com/first",
    "https://github.com/cloudflare/meet",
    "https://example.com/second",
    "https://github.com/cloudflare/workers-sdk",
    "https://example.com/second",
    "javascript:alert(1)",
  ];
  expect(groupLinks(hrefs).map((link) => link.href)).toEqual([
    hrefs[0]!,
    hrefs[2]!,
    hrefs[1]!,
    hrefs[3]!,
  ]);
});

test("YouTube and X aliases group together without combining unrelated Google products", () => {
  const hrefs = [
    "https://youtu.be/dQw4w9WgXcQ",
    "https://x.com/ada/status/1",
    "https://docs.google.com/document/d/1",
    "https://www.youtube.com/watch?v=abcdefghijk",
    "https://twitter.com/ada/status/2",
    "https://drive.google.com/file/d/1",
  ];
  expect(groupLinks(hrefs).map((link) => link.href)).toEqual([
    hrefs[0]!,
    hrefs[3]!,
    hrefs[1]!,
    hrefs[4]!,
    hrefs[2]!,
    hrefs[5]!,
  ]);
});
