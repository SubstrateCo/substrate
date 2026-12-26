import { z } from "zod";

export const interfaceIconNames = [
  "Activity",
  "ArrowDown",
  "ArrowUp",
  "Bell",
  "Calendar",
  "Check",
  "CircleCheck",
  "CircleHelp",
  "Clock",
  "Contact",
  "DollarSign",
  "File",
  "Flag",
  "Folder",
  "Heart",
  "House",
  "Info",
  "List",
  "Mail",
  "MapPin",
  "MessageSquare",
  "Package",
  "Phone",
  "Star",
  "Table2",
  "TrendingDown",
  "TrendingUp",
  "TriangleAlert",
  "User",
  "Users",
  "Utensils",
  "X",
] as const;

const kind = z.enum([
  "Card",
  "Sparkline",
  "Icon",
  "Stack",
  "Row",
  "Wrap",
  "Grid",
  "Split",
  "Sidebar",
  "Tabs",
  "TabPanel",
  "Layer",
  "ScrollArea",
  "Section",
  "Divider",
  "Heading",
  "Text",
  "Badge",
  "Metric",
  "DataTable",
  "List",
  "BarChart",
  "LineChart",
  "Scene",
  "Group",
  "Path",
  "Rect",
  "Circle",
  "Ellipse",
  "Line",
  "Polygon",
  "Label",
]);

export type InterfaceNode = {
  id?: string;
  type: z.infer<typeof kind>;
  props: Record<string, string | number | boolean>;
  children: InterfaceNode[];
};

const number = z.number().min(-100000).max(100000);
const length = number.nonnegative();
const text = z.string().max(4000);
const color = z
  .string()
  .regex(
    /^(?:#[\da-fA-F]{6}|#[\da-fA-F]{3}|none|currentColor|primary|muted|accent|success|warning|destructive|foreground|background|chart-[1-6])$/,
  );
const coordinates = z
  .string()
  .max(8192)
  .regex(/^[\d., +-]+$/);
const props = z
  .strictObject({
    name: z.enum(interfaceIconNames),
    size: z.number().int().min(8).max(128),
    color,
    align: z.enum(["start", "center", "end", "stretch"]),
    justify: z.enum(["start", "center", "end", "between"]),
    text,
    title: text,
    label: text,
    detail: text,
    value: z.union([text, z.number()]),
    searchable: z.boolean(),
    gap: z.number().int().min(0).max(64),
    columns: z.number().int().min(1).max(12),
    viewBox: z
      .string()
      .max(80)
      .regex(/^-?\d+ -?\d+ [1-9]\d* [1-9]\d*$/),
    x: number,
    y: number,
    x1: number,
    x2: number,
    y1: number,
    y2: number,
    cx: number,
    cy: number,
    width: length,
    height: length,
    r: length,
    rx: length,
    ry: length,
    translateX: number,
    translateY: number,
    rotate: number,
    fill: color,
    stroke: color,
    strokeWidth: length,
    opacity: z.number().min(0).max(1),
    d: z
      .string()
      .max(8192)
      .regex(/^[Mm][MmZzLlHhVvCcSsQqTtAaEe\d., +-]*$/),
    points: coordinates,
    fontSize: length,
    textAnchor: z.enum(["start", "middle", "end"]),
  })
  .partial();

const node: z.ZodType<InterfaceNode> = z.lazy(() =>
  z
    .strictObject({
      id: z.string().min(1).max(100),
      type: kind,
      props: props.default({}),
      children: z.array(node).max(1000).default([]),
    })
    .partial({ id: true })
    .refine(
      (n) => n.type !== "Icon" || (n.props.name && !n.children.length),
      "Icon needs a bundled Lucide name and no children",
    ),
);

const branch = z.object({ children: z.array(z.unknown()).optional() });
// Walk before recursive parsing so even hostile inputs have bounded stack usage.
export const interfaceNode = z
  .unknown()
  .refine((input) => {
    let level = [input];
    let count = 0;
    for (let depth = 0; level.length; depth++) {
      if (depth > 24) return false;
      const next: unknown[] = [];
      for (const item of level) {
        if (++count > 3000) return false;
        const children = branch.safeParse(item).data?.children;
        if (children) {
          if (children.length + next.length > 3000) return false;
          next.push(...children);
        }
      }
      level = next;
    }
    return true;
  }, "Interface exceeds nesting or node limits")
  .pipe(node)
  .refine((value) => JSON.stringify(value).length <= 500000, "Interface output is too large");
