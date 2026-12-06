import { contentLinks } from "./link-content";
import { expect, test } from "bun:test";

test("extracts clickable Markdown links and bare domains, not code or images", () => {
  const body = [
    "[Proposal](https://example.com/proposal?token=one)",
    "See example.org/help and <https://example.net/a>.",
    "`https://code.test/inline`",
    "```txt\nhttps://code.test/block\n```",
    "![image](https://images.test/pic.png)",
    "[Reference][ref]\n\n[ref]: https://example.edu/reference",
  ].join("\n\n");
  expect(contentLinks(body).map((link) => link.href)).toEqual([
    "https://example.com/proposal?token=one",
    "https://example.org/help",
    "https://example.net/a",
    "https://example.edu/reference",
  ]);
});

test("deduplicates repeated destinations per source while preserving fragments and signatures", () => {
  expect(
    contentLinks(
      "https://example.com/a https://example.com/a https://example.com/a#two https://example.com/a?sig=one",
    ).map((link) => link.href),
  ).toEqual([
    "https://example.com/a",
    "https://example.com/a#two",
    "https://example.com/a?sig=one",
  ]);
});

test("a body without a scheme, localhost, a character reference or a continued dot has no link", () => {
  // The database reads only link source candidates: bodies that match one of these.
  const candidate = /http|localhost|&|[.。．｡]\S/i;
  const alphabet =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 /?#[]()<>*_`!-.\n";
  let seed = 7;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let sample = 0; sample < 5000; sample++) {
    const body = Array.from(
      { length: 1 + Math.floor(next() * 60) },
      () => alphabet[Math.floor(next() * alphabet.length)],
    ).join("");
    if (!candidate.test(body)) expect(contentLinks(body)).toEqual([]);
  }
  for (const body of [
    "See example.org/help",
    "[Doc](HTTP://intranet/doc)",
    "<http://localhost:3000>",
    "localhost:3000 is up",
    "[x](https&#58;//example&#46;com)",
  ])
    expect(contentLinks(body).length).toBeGreaterThan(0);
});

test("does not turn unsafe Markdown destinations into tracked URLs", () => {
  expect(contentLinks("[bad](javascript:alert) [bad](https://user:pass@example.com)")).toEqual([]);
});

test("reference links keep their first definition, including definitions inside quotes", () => {
  expect(
    contentLinks(
      "[Plan][ref]\n\n> [ref]: https://example.com/plan\n\n[ref]: https://example.com/other",
    ).map((link) => link.href),
  ).toEqual(["https://example.com/plan"]);
});
