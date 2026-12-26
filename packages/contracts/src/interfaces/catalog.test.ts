import { describeComponents, inspectTree } from "./catalog.ts";
import { interfaceNode } from "./nodes.ts";
import { test, expect } from "bun:test";

test("catalog loads just the requested design guidance or components", () => {
  expect(describeComponents("Row Grid").components?.map((c) => c.name)).toEqual(["Row", "Grid"]);
  expect(describeComponents("visualization").guide).toContain("units");
  expect(describeComponents("design").guide).toContain("reading order");
  expect(describeComponents("icons").guide).toContain("MapPin");
});
test("preview catches ignored children, props and misplaced graphics without returning data", () => {
  const result = inspectTree(
    interfaceNode.parse({
      type: "Tabs",
      children: [
        { type: "Text", props: { text: "Secret", columns: 5 }, children: [{ type: "Path" }] },
      ],
    }),
  );
  const messages = result.issues.join(" ");
  expect(result.total).toBe(3);
  expect(messages).toContain("TabPanel");
  expect(messages).toContain("columns");
  expect(messages).toContain("Scene");
  expect(JSON.stringify(result)).not.toContain("Secret");
  expect(
    inspectTree(
      interfaceNode.parse({ type: "Stack", children: Array(50).fill({ type: "Circle" }) }),
    ).issues,
  ).toHaveLength(8);
});
test("a composed trend and a labeled scene pass inspection", () => {
  const result = inspectTree(
    interfaceNode.parse({
      type: "Card",
      children: [
        {
          type: "Metric",
          props: { value: 7 },
          children: [
            {
              type: "Sparkline",
              props: { title: "Changes" },
              children: [{ type: "Metric", props: { label: "A", value: 0 } }],
            },
          ],
        },
        {
          type: "Scene",
          props: { viewBox: "0 0 100 100" },
          children: [
            {
              type: "Group",
              props: { label: "Item" },
              children: [{ type: "Rect", props: { width: 20, height: 20 } }],
            },
          ],
        },
      ],
    }),
  );
  expect(result.issues).toEqual([]);
});
