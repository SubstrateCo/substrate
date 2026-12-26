import { interfaceIconNames, type InterfaceNode } from "./nodes.ts";

type Kind = InterfaceNode["type"];
const layout = "gap align justify";
const text = "text value label title";
const title = "title label";
const chart = "title label stroke color fill";
const paint = "fill stroke strokeWidth opacity";
const row = (props: string, children: string, use: string) => ({ props, children, use });
const primitive = (props: string, use: string) => row(props + " " + paint, "", use);
const graphics = "Group Path Rect Circle Ellipse Line Polygon Label Icon";

export const interfaceCatalog = {
  Card: row(
    "label " + layout,
    "content",
    "Group related items on one surface. Avoid nesting cards.",
  ),
  Stack: row(layout, "content", "Read vertically in order."),
  Row: row(layout, "content", "Align short items horizontally. Also defines a table row."),
  Wrap: row(layout, "content", "Flow variable-length items onto new lines."),
  Grid: row(
    "columns gap",
    "content",
    "Compare peers in 1-12 equal columns. Collapses on narrow screens.",
  ),
  Split: row("gap", "content", "Compare two sides. Stacks on mobile."),
  Sidebar: row("gap", "content", "First child provides context for the remaining content."),
  Tabs: row(title, "TabPanel", "Separate independent views. Give each panel an id and title."),
  TabPanel: row(title, "content", "One tab and its contents."),
  Layer: row("", "content", "First child forms the base. Others appear at its top right."),
  ScrollArea: row(title, "content", "Contain a long list with a sticky heading."),
  Section: row(title + " detail", "content", "Introduce a group without a border."),
  Divider: row("", "", "Separate sections."),
  Heading: row(text, "", "Name the next group."),
  Text: row(text + " detail", "", "Show prose or a value with explanation."),
  Badge: row(
    text + " color fill stroke",
    "",
    "Mark status. Use success, warning or destructive with text.",
  ),
  Metric: row(
    "label title value text detail fill stroke color",
    "content",
    "Emphasize a value. Can contain a Sparkline or serve as a chart point.",
  ),
  DataTable: row(
    title + " searchable",
    "Row",
    "Compare records. First row contains headers. Use Text, Badge, Metric or Icon cells.",
  ),
  List: row(title + " searchable", "content", "Find and select individual items."),
  BarChart: row(
    chart,
    "Metric",
    "Rank categories. Give each point a label and finite numeric value.",
  ),
  LineChart: row(chart, "Metric", "Show ordered change. Sort by time first."),
  Sparkline: row(
    chart,
    "Metric",
    "Show a compact trend beside a value. Include an accessible title.",
  ),
  Scene: row(
    title + " viewBox",
    graphics,
    "Draw spatial relationships with a viewBox such as 0 0 640 400.",
  ),
  Group: row(
    "label detail translateX translateY rotate " + paint,
    graphics,
    "Transform a group of shapes. A label makes it selectable.",
  ),
  Path: primitive("d", "Draw an SVG path beginning with M or m."),
  Rect: primitive("x y width height rx ry", "Draw a rectangle with positive width and height."),
  Circle: primitive("cx cy r", "Use a center and positive radius."),
  Ellipse: primitive("cx cy rx ry", "Use a center and two positive radii."),
  Line: row("x1 y1 x2 y2 stroke strokeWidth opacity", "", "Connect two points."),
  Polygon: primitive("points", "Use at least three coordinate pairs."),
  Label: row(
    text + " x y fontSize textAnchor color fill opacity",
    "",
    "Caption content or position text in a scene.",
  ),
  Icon: row(
    "name size color label x y",
    "",
    "Use a bundled Lucide name. Label informative icons. Coordinates apply in a scene.",
  ),
} satisfies Record<Kind, ReturnType<typeof row>>;

const advice = {
  design:
    "Start with the question and its natural reading order. Put the answer or object first. Use prose for explanation, a list for finding, a table for comparison, a scene for positions. Group by meaning, use one focal point and omit repeated headings. Prefer Wrap for variable labels. Check empty data, long names, and narrow widths. Alignment: start, center, end, stretch. Justify: start, center, end, between. Gap: 0–64 px.",
  visualization:
    "Use bars for magnitudes, a line for ordered change, a sparkline for supporting context. State units, time window and comparison basis. Keep categories distinguishable without color. Preserve zero and negative values. Never connect across missing data without explaining gaps. For spatial views use a consistent coordinate system, labeled groups, and a readable legend. Use a table when precision matters more than pattern.",
};

export function describeComponents(query: string) {
  const key = query.trim().toLowerCase();
  if (key === "design" || key === "visualization") return { guide: advice[key] };
  if (key === "icons") return { guide: interfaceIconNames.join(", ") };
  const entries = Object.entries(interfaceCatalog);
  const exact = entries.filter(([name]) => key.split(/[ ,]+/).includes(name.toLowerCase()));
  const found = exact.length
    ? exact
    : entries.filter(([name, item]) => (name + " " + item.use).toLowerCase().includes(key));
  return found.length && key
    ? { components: found.slice(0, 6).map(([name, item]) => ({ name, ...item })) }
    : { guide: entries.map(([name]) => name).join(", ") };
}

export function inspectTree(root: InterfaceNode) {
  const issues: string[] = [];
  const counts: Partial<Record<Kind, number>> = {};
  let total = 0;
  function visit(node: InterfaceNode, path: string, parent?: Kind) {
    const { type, props, children } = node;
    total++;
    counts[type] = (counts[type] ?? 0) + 1;
    const rule = interfaceCatalog[type];
    const warn = (message: string) => {
      if (issues.length < 8) issues.push(path + " (" + type + "): " + message);
    };
    const scene = parent === "Scene" || parent === "Group";
    if (scene && !graphics.split(" ").includes(type)) warn("Use a scene primitive here.");
    const onlyInScene = type !== "Icon" && type !== "Label" && graphics.split(" ").includes(type);
    if (!scene && onlyInScene) warn("Place inside Scene or Group.");
    if (type === "TabPanel" && parent !== "Tabs") warn("Place inside Tabs.");
    if (parent === "Tabs" && !props.title && !props.label) warn("Supply a tab title.");
    const unused = Object.keys(props).filter((k) => !rule.props.split(" ").includes(k));
    if (unused.length) warn("Unsupported props: " + unused.join(", "));
    if (!rule.children && children.length) warn("Children are ignored.");
    const specificChildren = rule.children && rule.children !== "content";
    if (specificChildren && !children.length)
      warn("Add " + rule.children + " children or an empty state.");
    if (
      specificChildren &&
      rule.children !== graphics &&
      children.some((c) => c.type !== rule.children)
    )
      warn("Expected only " + rule.children + " children.");
    if (
      type === "DataTable" &&
      children.some((c) => c.children.length !== children[0]?.children.length)
    )
      warn("Match the header column count.");
    if (type === "Grid" && Number(props.columns) > children.length)
      warn("Reduce columns to avoid empty space.");
    const chartPoint = parent && interfaceCatalog[parent].children === "Metric";
    if (type === "Metric" && chartPoint && !Number.isFinite(props.value))
      warn("Prefer a finite numeric chart value.");
    if (type === "Path" && !props.d) warn("Supply path data in d.");
    const ids = new Set<string>();
    children.forEach((child, i) => {
      if (child.id && ids.has(child.id)) warn("Use unique sibling IDs.");
      if (child.id) ids.add(child.id);
      visit(child, path + "." + i, type);
    });
  }
  visit(root, "root");
  return { total, counts, issues };
}
