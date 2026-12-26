import { interfaceDefinition } from "./definition.ts";
import { interfaceNode } from "./nodes.ts";
import { expect, test } from "bun:test";

test("a bundled Lucide icon works in a scene and a normal layout", () => {
  const icon = {
    type: "Icon",
    props: { name: "MapPin", size: 20, color: "accent", label: "Entrance" },
  } as const;
  for (const type of ["Scene", "Row"]) {
    expect(interfaceNode.parse({ type, children: [icon] }).children[0]).toEqual({
      ...icon,
      children: [],
    });
  }
  for (const props of [
    {},
    { name: "remote.svg" },
    { name: "MapPin", size: -1 },
    { name: "MapPin", color: "url(https://invalid)" },
  ]) {
    expect(interfaceNode.safeParse({ type: "Icon", props }).success).toBe(false);
  }
});

test("render trees reject executable properties, unknown elements and excessive complexity", () => {
  for (const node of [
    { type: "script" },
    { type: "Group", props: { onClick: "run()" } },
    { type: "Path", props: { d: "<svg/>" } },
    { type: "Row", children: Array(1001).fill({ type: "Text" }) },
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
  expect(interfaceDefinition.parse({ root }).sources).toEqual([]);
  for (const definition of [
    {},
    { root, script: "return {}" },
    { root, sources: [source, source] },
  ]) {
    expect(interfaceDefinition.safeParse(definition).success).toBe(false);
  }
});
