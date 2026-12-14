import { remarkLinkPreviews } from "./remark-link-previews";
import type { MarkdownNode } from "./transform-text";
import { expect, test } from "bun:test";

const paragraph = (...urls: string[]): MarkdownNode => ({
  type: "paragraph",
  children: urls.flatMap((url, index) => [
    ...(index ? [{ type: "text", value: "\n" }] : []),
    { type: "link", url, children: [{ type: "text", value: url }] },
  ]),
});
const groupHrefs = (node: MarkdownNode) =>
  JSON.parse(node.data?.hProperties?.["data-link-previews"] ?? "[]");

test("groups adjacent bare links including ordinary websites and deduplicates destinations", () => {
  const tree = {
    type: "root",
    children: [
      paragraph("https://example.com", "https://x.com/a/status/1"),
      paragraph("https://example.com", "https://youtu.be/dQw4w9WgXcQ"),
    ],
  };
  remarkLinkPreviews()(tree);
  expect(tree.children).toHaveLength(1);
  expect(groupHrefs(tree.children[0]!)).toEqual([
    "https://example.com",
    "https://x.com/a/status/1",
    "https://youtu.be/dQw4w9WgXcQ",
  ]);
});

test("keeps labelled and inline links as authored and leaves over-budget links readable", () => {
  const labelled = paragraph("https://example.com");
  labelled.children![0]!.children![0]!.value = "Read this";
  const inline = paragraph("https://example.com");
  inline.children!.unshift({ type: "text", value: "Read " });
  const overflow = paragraph("https://example.com/5");
  const tree = {
    type: "root",
    children: [
      labelled,
      inline,
      ...[1, 2, 3, 4].map((n) => paragraph(`https://example.com/${n}`)),
      overflow,
    ],
  };
  remarkLinkPreviews()(tree);
  expect(tree.children.slice(0, 2)).toEqual([labelled, inline]);
  expect(groupHrefs(tree.children[2]!)).toHaveLength(4);
  expect(tree.children[3]).toBe(overflow);
});
