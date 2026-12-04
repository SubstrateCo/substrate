import { remarkWorkspaceReferences } from "./remark-workspace-references";
import { describe, expect, test } from "bun:test";

const id = "00000000-0000-4000-8000-000000000001";

describe("workspace references in message Markdown", () => {
  test("joins punctuation to a reference but keeps normal word spacing", () => {
    const tree: Parameters<ReturnType<typeof remarkWorkspaceReferences>>[0] = {
      type: "paragraph",
      children: [{ type: "text", value: `@[task:${id}] : update @[task:${id}] today` }],
    };
    remarkWorkspaceReferences()(tree);
    expect(tree.children?.map((node) => node.value)).toEqual([
      undefined,
      ": update ",
      undefined,
      " today",
    ]);
  });
  test("keeps reference identity separate from surrounding message text", () => {
    const tree: Parameters<ReturnType<typeof remarkWorkspaceReferences>>[0] = {
      type: "paragraph",
      children: [{ type: "text", value: `Review @[task:${id}] today` }],
    };

    remarkWorkspaceReferences()(tree);

    expect(tree.children).toEqual([
      { type: "text", value: "Review " },
      {
        type: "workspaceReference",
        data: {
          hName: "span",
          hProperties: { "data-reference-kind": "task", "data-reference-id": id },
        },
        children: [],
      },
      { type: "text", value: " today" },
    ]);
  });

  test.each(["code", "inlineCode", "link", "linkReference", "image", "imageReference"])(
    "keeps reference syntax literal inside %s",
    (type) => {
      const child = { type: "text", value: `@[task:${id}]` };
      const tree = { type: "root", children: [{ type, children: [child] }] };

      remarkWorkspaceReferences()(tree);

      expect(tree.children[0]!.children).toEqual([child]);
    },
  );

  test("leaves unsupported kinds and malformed reference IDs as text", () => {
    const value = `@[document:${id}] @[person:alex]`;
    const tree = { type: "paragraph", children: [{ type: "text", value }] };

    remarkWorkspaceReferences()(tree);

    expect(tree.children).toEqual([{ type: "text", value }]);
  });

  test("transforms nested references and joins their punctuation", () => {
    const paragraph: Parameters<ReturnType<typeof remarkWorkspaceReferences>>[0] = {
      type: "paragraph",
      children: [
        {
          type: "strong",
          children: [{ type: "text", value: `@[task:${id}] , ready` }],
        },
      ],
    };

    remarkWorkspaceReferences()(paragraph);

    const children = paragraph.children?.[0]?.children;
    expect(children?.[0]?.data?.hProperties).toEqual({
      "data-reference-kind": "task",
      "data-reference-id": id,
    });
    expect(children?.[1]).toEqual({ type: "text", value: ", ready" });
  });

  test("keeps unmatched text nodes and their metadata intact", () => {
    const child = {
      type: "text",
      value: "No reference here",
      data: { hName: "span" },
    };
    const tree = { type: "paragraph", children: [child] };

    remarkWorkspaceReferences()(tree);

    expect(tree.children[0]).toBe(child);
    expect(tree.children[0]?.data).toEqual({ hName: "span" });
  });

  test.each(["agent", "channel", "thread"])(
    "renders a structured %s reference, not plain hashtags",
    (kind) => {
      const tree: Parameters<ReturnType<typeof remarkWorkspaceReferences>>[0] = {
        type: "paragraph",
        children: [{ type: "text", value: `#general @[${kind}:${id}]` }],
      };
      remarkWorkspaceReferences()(tree);
      expect(tree.children?.[0]).toEqual({ type: "text", value: "#general " });
      expect(tree.children?.[1]?.data?.hProperties).toEqual({
        "data-reference-kind": kind,
        "data-reference-id": id,
      });
    },
  );
});
