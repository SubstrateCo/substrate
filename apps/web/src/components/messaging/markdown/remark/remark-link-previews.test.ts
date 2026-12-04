import { remarkLinkPreviews } from "./remark-link-previews";
import type { MarkdownNode } from "./transform-text";
import { expect, test } from "bun:test";

test("only the first two standalone recognized URLs expand, not unknown domains or inline links", () => {
  const paragraph = (url: string, standalone = true): MarkdownNode => ({
    type: "paragraph",
    children: [
      ...(!standalone ? [{ type: "text", value: "Read " }] : []),
      { type: "link", url, children: [{ type: "text", value: url }] },
    ],
  });
  const children = [
    paragraph("https://example.com"),
    paragraph("https://github.com/acme/work", false),
    paragraph("https://github.com/acme/work/issues/1"),
    paragraph("https://www.reddit.com/r/acme/comments/abc/plan"),
    paragraph("https://docs.google.com/document/d/abc"),
  ];
  remarkLinkPreviews()({ type: "root", children });
  expect(children.map((node) => !!node.data?.hProperties?.["data-link-preview"])).toEqual([
    false,
    false,
    true,
    true,
    false,
  ]);
});
