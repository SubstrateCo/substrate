import { remarkMessageLinks } from "./remark-message-links";
import { describe, expect, test } from "bun:test";

describe("message links", () => {
  test("links text inside formatting without changing code or authored links", () => {
    const protectedNodes = [
      { type: "code", value: "example.com/code" },
      { type: "inlineCode", value: "example.com/inline" },
      {
        type: "link",
        url: "https://other.example",
        children: [{ type: "text", value: "example.com" }],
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
