import { remarkMessageLinks } from "./remark-message-links";
import type { MarkdownNode } from "./transform-text";
import { describe, expect, test } from "bun:test";

describe("message links", () => {
  test.each([
    "PROMPT.md",
    "project.PROMPT.md",
    "README.MD",
    "setup.sh",
    "archive.zip",
    "video.mov",
    "docs/PROMPT.md",
    "./example.com",
    "/etc/example.com",
    "C:\\work\\example.com",
    "example.com\\config",
    "src/example.com/config",
    "user@example.com",
    "v1.2.3",
  ])("keeps filename-like and non-URL text unchanged: %s", (value) => {
    const tree: MarkdownNode = {
      type: "root",
      children: [{ type: "text", value: `Read ${value} next.` }],
    };
    const before = structuredClone(tree);
    remarkMessageLinks()(tree);
    expect(tree).toEqual(before);
  });

  test.each([
    ["example.com", "https://example.com"],
    ["example.org/help", "https://example.org/help"],
    ["service.ai", "https://service.ai"],
    ["www.prompt.md", "https://www.prompt.md"],
    ["https://PROMPT.md", "https://PROMPT.md"],
    ["https://example.com/help?file=PROMPT.md", "https://example.com/help?file=PROMPT.md"],
    ["http://example.com/README.md", "http://example.com/README.md"],
    ["https://example.com/archive.zip", "https://example.com/archive.zip"],
  ])("preserves web links: %s", (value, url) => {
    const tree: MarkdownNode = {
      type: "root",
      children: [{ type: "text", value: `Read ${value} next.` }],
    };
    remarkMessageLinks()(tree);
    expect(tree.children).toEqual([
      { type: "text", value: "Read " },
      { type: "link", url, children: [{ type: "text", value }] },
      { type: "text", value: " next." },
    ]);
  });

  test("does not lose skipped filenames between valid links", () => {
    const tree: MarkdownNode = {
      type: "root",
      children: [{ type: "text", value: "example.com then PROMPT.md then example.org" }],
    };
    remarkMessageLinks()(tree);
    expect(tree.children).toEqual([
      {
        type: "link",
        url: "https://example.com",
        children: [{ type: "text", value: "example.com" }],
      },
      { type: "text", value: " then PROMPT.md then " },
      {
        type: "link",
        url: "https://example.org",
        children: [{ type: "text", value: "example.org" }],
      },
    ]);
  });

  test("links text inside formatting without changing code or authored links", () => {
    const protectedNodes = [
      { type: "code", value: "example.com/code" },
      { type: "inlineCode", value: "example.com/inline" },
      {
        type: "link",
        url: "https://other.example",
        children: [{ type: "text", value: "example.com" }],
      },
      {
        type: "link",
        url: "https://prompt.md",
        children: [{ type: "text", value: "PROMPT.md" }],
      },
      { type: "linkReference", children: [{ type: "text", value: "example.com" }] },
      { type: "image", url: "https://example.com/image.png" },
      { type: "imageReference", children: [{ type: "text", value: "example.com" }] },
    ];
    const before = structuredClone(protectedNodes);
    const formatted: Parameters<ReturnType<typeof remarkMessageLinks>>[0] = {
      type: "strong",
      children: [{ type: "text", value: "Read example.org/help." }],
    };
    const tree = { type: "root", children: [...protectedNodes, formatted] };
    remarkMessageLinks()(tree);
    expect(tree.children.slice(0, protectedNodes.length)).toEqual(before);
    const expected = [
      { type: "text", value: "Read " },
      {
        type: "link",
        url: "https://example.org/help",
        children: [{ type: "text", value: "example.org/help" }],
      },
      { type: "text", value: "." },
    ];
    expect(formatted.children).toEqual(expected);
  });

  test("does not create external handlers for non-web schemes", () => {
    const tree = {
      type: "root",
      children: [{ type: "text", value: "file:///secret javascript:alert(1) ftp://example.com" }],
    };
    const before = structuredClone(tree);
    remarkMessageLinks()(tree);
    expect(tree).toEqual(before);
  });
});
