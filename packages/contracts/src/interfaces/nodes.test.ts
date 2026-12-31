import { interfaceDefinition } from "./definition.ts";
import { interfaceNode } from "./nodes.ts";
import { expect, test } from "bun:test";

test("icons require a bundled name and cannot have children", () => {
  const icon = {
    type: "Icon",
    props: { name: "MapPin", size: 20, color: "accent", label: "Entrance" },
  } as const;
  for (const type of ["Scene", "Row"]) {
    expect(interfaceNode.safeParse({ type, children: [icon] }).success).toBe(true);
  }
  expect(interfaceNode.safeParse({ type: "Icon", props: {} }).success).toBe(false);
  expect(interfaceNode.safeParse({ ...icon, children: [{ type: "Text" }] }).success).toBe(false);
});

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

test("definitions choose one rendering strategy and unique source keys", () => {
  const root = { type: "Text", props: { text: "Hello" } };
  const source = { key: "rooms", tableId: crypto.randomUUID(), columns: [crypto.randomUUID()] };
  expect(interfaceDefinition.safeParse({ root, sources: [source] }).success).toBe(true);
  expect(interfaceDefinition.safeParse({ script: "return {}" }).success).toBe(true);
  for (const definition of [
    {},
    { root, script: "return {}" },
    { root, sources: [source, source] },
  ]) {
    expect(interfaceDefinition.safeParse(definition).success).toBe(false);
  }
});
