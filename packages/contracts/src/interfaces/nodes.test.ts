import { interfaceNode } from "./nodes.ts";
import { expect, test } from "bun:test";

test("render trees reject excessive node counts and nesting before recursive parsing", () => {
  expect(interfaceNode.safeParse({ type: "Group", children: [{ type: "Text" }] }).success).toBe(
    true,
  );
  for (const node of [
    {
      type: "Row",
      children: Array.from({ length: 1000 }, () => ({
        type: "Row",
        children: [{ type: "Text" }, { type: "Text" }],
      })),
    },
  ]) {
    expect(interfaceNode.safeParse(node).success).toBe(false);
  }
  type DeepNode = { type: string; children?: DeepNode[] };
  let root: DeepNode = { type: "Text" };
  for (let i = 0; i < 10000; i++) root = { type: "Stack", children: [root] };
  expect(interfaceNode.safeParse(root).success).toBe(false);
});
