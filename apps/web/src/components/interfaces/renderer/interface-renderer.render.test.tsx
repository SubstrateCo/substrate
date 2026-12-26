import "@/components/test-support";
import { interfaceIconNames, type InterfaceNode } from "@substrate/contracts/interfaces";

import { afterEach, describe, expect, spyOn, test } from "bun:test";

const { cleanup, fireEvent, render, within } = await import("@testing-library/react");
const { InterfaceRenderer } = await import("./index");

afterEach(cleanup);

function node(
  type: InterfaceNode["type"],
  props: Record<string, string | number | boolean> = {},
  children: InterfaceNode[] = [],
  id?: string,
): InterfaceNode {
  return id ? { id, type, props, children } : { type, props, children };
}

describe("InterfaceRenderer", () => {
  test("a financial card composes a metric, annotations and a trend on one surface", () => {
    const root = node("Card", { label: "Financial summary" }, [
      node("Row", { justify: "between" }, [
        node("Label", { text: "Net revenue" }),
        node("Badge", { text: "+12%" }),
      ]),
      node("Metric", { value: "$142,000" }, [
        node("Text", { text: "Compared with last week" }),
        node("Sparkline", { title: "Revenue trend" }, [
          node("Metric", { value: 100000 }),
          node("Metric", { value: 142000 }),
        ]),
      ]),
    ]);
    const view = render(<InterfaceRenderer root={root} />);
    const card = view.getByRole("group", { name: "Financial summary" });
    for (const text of ["Net revenue", "+12%", "$142,000", "Compared with last week"])
      expect(within(card).getByText(text)).toBeTruthy();
    expect(within(card).getByRole("img", { name: "Revenue trend" })).toBeTruthy();
    expect(card.querySelector('[data-slot="card"]')).toBeNull();
  });
  test("renders layout and content primitives", () => {
    const root = node("Stack", { gap: 16 }, [
      node("Section", { title: "Overview", detail: "Live snapshot" }, [
        node("Heading", { text: "Dinner service" }),
        node("Row", { gap: 8 }, [
          node("Badge", { text: "Available", fill: "success" }),
          node("Badge", { text: "Reserved", fill: "warning" }),
          node("Label", { text: "7:30 PM" }),
        ]),
        node("Wrap", { gap: 4 }, [
          node("Text", { text: "Main dining room", detail: "Six tables" }),
        ]),
        node("Divider"),
        node("Grid", { columns: 2, gap: 12 }, [
          node("Metric", { label: "Seats", value: 28, detail: "Across 6 tables" }),
          node("Metric", { label: "Occupied", value: "10" }),
        ]),
        node("Split", { gap: 16 }, [
          node("Text", { text: "Left pane" }),
          node("Text", { text: "Right pane" }),
        ]),
        node("Sidebar", { gap: 16 }, [
          node("Text", { text: "Rail content" }),
          node("ScrollArea", { title: "Activity log" }, [
            node("Text", { text: "Party seated at T2" }),
          ]),
        ]),
        node("Layer", {}, [
          node("Text", { text: "Base layer" }),
          node("Badge", { text: "Overlay legend" }),
        ]),
      ]),
    ]);

    const view = render(<InterfaceRenderer root={root} />);

    expect(view.getByRole("heading", { name: "Overview" })).toBeTruthy();
    expect(view.getByRole("heading", { name: "Dinner service" })).toBeTruthy();
    expect(view.getByText("Available")).toBeTruthy();
    expect(view.getByText("Reserved")).toBeTruthy();
    expect(view.getByText("7:30 PM")).toBeTruthy();
    expect(view.getByText("Main dining room")).toBeTruthy();
    expect(view.getByText("28")).toBeTruthy();
    expect(view.getByText("Left pane")).toBeTruthy();
    expect(view.getByText("Rail content")).toBeTruthy();
    expect(view.getByText("Party seated at T2")).toBeTruthy();
    expect(view.getByText("Overlay legend")).toBeTruthy();
  });

  test("renders every bundled Lucide icon with proper accessibility in layouts and scenes", () => {
    const layoutIcons = node(
      "Wrap",
      { gap: 8 },
      interfaceIconNames.map((name) =>
        node("Icon", { name, size: 20, color: "primary", label: `Icon ${name}` }),
      ),
    );
    const decorativeIcon = node("Icon", { name: "Utensils", size: 24, color: "#13735d" });
    const sceneWithIcons = node("Scene", { viewBox: "0 0 200 100", title: "Icon scene" }, [
      node("Icon", {
        name: "MapPin",
        x: 40,
        y: 20,
        size: 18,
        color: "warning",
        label: "Entry pin",
      }),
      node("Icon", { name: "Check", x: 100, y: 20, size: 16, color: "success" }),
    ]);

    const view = render(
      <InterfaceRenderer root={node("Stack", {}, [layoutIcons, decorativeIcon, sceneWithIcons])} />,
    );

    for (const name of interfaceIconNames) {
      const icon = view.getByRole("img", { name: `Icon ${name}` });
      expect(icon.tagName.toLowerCase()).toBe("svg");
      expect(icon.getAttribute("width")).toBe("20");
      expect(icon.getAttribute("height")).toBe("20");
      expect(icon.getAttribute("stroke")).toBe("var(--primary)");
      expect(icon.getAttribute("aria-hidden")).toBeNull();
    }

    const scene = view.getByRole("img", { name: "Icon scene" });
    const entryPin = within(scene).getByRole("img", { name: "Entry pin" });
    expect(entryPin.getAttribute("x")).toBe("40");
    expect(entryPin.getAttribute("y")).toBe("20");
    expect(entryPin.getAttribute("width")).toBe("18");
    expect(entryPin.getAttribute("stroke")).toBe("var(--warning)");

    const decorativeSvgs = Array.from(view.container.querySelectorAll('svg[aria-hidden="true"]'));
    expect(decorativeSvgs.length).toBeGreaterThanOrEqual(2);
    expect(decorativeSvgs.some((svg) => svg.getAttribute("stroke") === "#13735d")).toBe(true);
    expect(decorativeSvgs.some((svg) => svg.getAttribute("x") === "100")).toBe(true);
  });

  test("ignores unknown, prototype, or child-bearing icon nodes safely", () => {
    const unsafeIcons = node("Row", {}, [
      node("Icon", { name: "constructor", label: "Bad proto" }),
      node("Icon", { name: "NotARealIcon", label: "Unknown icon" }),
      node("Icon", { name: "Star", label: "Safe star" }, [
        node("Text", { text: "Should never render" }),
      ]),
    ]);

    const view = render(<InterfaceRenderer root={unsafeIcons} />);

    expect(view.queryByRole("img", { name: "Bad proto" })).toBeNull();
    expect(view.queryByRole("img", { name: "Unknown icon" })).toBeNull();
    expect(view.getByRole("img", { name: "Safe star" })).toBeTruthy();
    expect(view.queryByText("Should never render")).toBeNull();
  });

  test("supports SVG scene primitives and keyboard selection with shared state across tabs", () => {
    const floorPlan = node("Scene", { viewBox: "0 0 520 300", title: "Dining room" }, [
      node("Path", { d: "M219 284H18V18H502V284H301", stroke: "muted", strokeWidth: 2 }),
      node("Rect", { x: 20, y: 20, width: 40, height: 20, rx: 4, fill: "accent" }),
      node("Ellipse", { cx: 450, cy: 50, rx: 20, ry: 12, fill: "chart-2" }),
      node("Line", { x1: 20, y1: 280, x2: 200, y2: 280, stroke: "foreground" }),
      node("Polygon", { points: "300,20 320,40 280,40", fill: "chart-3" }),
      node("Label", { x: 259, y: 288, textAnchor: "middle", text: "ENTRY" }),
      node(
        "Group",
        { translateX: 100, translateY: 89, label: "Table 1", detail: "4 seats · Available" },
        [
          node("Group", { rotate: 90 }, [
            node("Rect", {
              x: -12,
              y: -50,
              width: 24,
              height: 13,
              rx: 5,
              fill: "success",
              opacity: 0.25,
            }),
          ]),
          node("Circle", { cx: 0, cy: 0, r: 32, stroke: "success", strokeWidth: 2, fill: "none" }),
          node("Label", { y: 5, textAnchor: "middle", text: "T1" }),
        ],
        "t1",
      ),
      node(
        "Group",
        { translateX: 252, translateY: 89, label: "Table 2", detail: "6 seats · Occupied" },
        [
          node("Circle", { cx: 0, cy: 0, r: 32, stroke: "foreground", strokeWidth: 2 }),
          node("Label", { y: 5, textAnchor: "middle", text: "T2" }),
        ],
        "t2",
      ),
    ]);

    const tableList = node(
      "List",
      { title: "Tables", searchable: true },
      [
        node(
          "Row",
          { label: "Table 1", detail: "4 seats · Available" },
          [
            node("Text", { text: "Table 1" }),
            node("Badge", { text: "Available", fill: "success" }),
          ],
          "t1",
        ),
        node(
          "Row",
          { label: "Table 2", detail: "6 seats · Occupied" },
          [node("Text", { text: "Table 2" }), node("Badge", { text: "Occupied" })],
          "t2",
        ),
      ],
      "table-list",
    );

    const root = node("Tabs", { title: "Service views" }, [
      node("TabPanel", { title: "Floor plan" }, [floorPlan], "floor"),
      node("TabPanel", { title: "Table list" }, [tableList], "list"),
    ]);

    const view = render(<InterfaceRenderer root={root} />);

    // Only active tab panel is mounted
    expect(view.getByText("ENTRY")).toBeTruthy();
    expect(view.queryByLabelText("Filter Tables")).toBeNull();

    // Keyboard select Table 1 via Enter, then ArrowRight to Table 2
    const t1 = view.getByRole("button", { name: "Table 1, 4 seats · Available" });
    const t2 = view.getByRole("button", { name: "Table 2, 6 seats · Occupied" });
    expect(t1.getAttribute("transform")).toBe("translate(100 89)");

    fireEvent.keyDown(t1, { key: "Enter" });
    expect(t1.getAttribute("aria-pressed")).toBe("true");
    expect(view.getByRole("status").textContent).toContain("Table 1");
    expect(view.getByRole("status").textContent).toContain("4 seats · Available");

    fireEvent.keyDown(t1, { key: "ArrowRight" });
    expect(t2.getAttribute("aria-pressed")).toBe("true");
    expect(view.getByRole("status").textContent).toContain("Table 2");

    // Switch to Table list tab: selection is preserved
    const listTab = view.getByRole("tab", { name: "Table list" });
    fireEvent.mouseDown(listTab);
    fireEvent.click(listTab);

    const filterInput = view.getByLabelText("Filter Tables");
    expect(view.getByRole("status").textContent).toContain("Table 2");
    const t2Row = view.getByRole("button", { name: /Table 2/ });
    expect(t2Row.getAttribute("aria-pressed")).toBe("true");

    // Local filter hides Table 2 and shows only Table 1
    fireEvent.change(filterInput, { target: { value: "Available" } });
    expect(filterInput).toHaveProperty("value", "Available");
    expect(view.getByText("Table 1")).toBeTruthy();
    expect(view.queryByText("Occupied")).toBeNull();

    // Switch away and back: filter value is preserved
    const floorTab = view.getByRole("tab", { name: "Floor plan" });
    fireEvent.mouseDown(floorTab);
    fireEvent.click(floorTab);
    fireEvent.mouseDown(listTab);
    fireEvent.click(listTab);
    expect(view.getByLabelText("Filter Tables")).toHaveProperty("value", "Available");

    // Clear filter restores all items
    fireEvent.click(view.getByRole("button", { name: "Clear Filter Tables" }));
    expect(view.getByText("Occupied")).toBeTruthy();

    // Clear selection removes status bar
    fireEvent.click(view.getByRole("button", { name: "Clear selection" }));
    expect(view.queryByRole("status")).toBeNull();
  });

  test("renders DataTable with first Row as headers, local search filtering, and row selection", () => {
    const table = node(
      "DataTable",
      { title: "Reservations", searchable: true },
      [
        node("Row", {}, [
          node("Text", { text: "Guest" }),
          node("Text", { text: "Party" }),
          node("Text", { text: "Status" }),
        ]),
        node(
          "Row",
          { label: "Lin", detail: "Party of 4 · Confirmed" },
          [
            node("Text", { text: "Lin" }),
            node("Text", { text: "4" }),
            node("Badge", { text: "Confirmed", fill: "success" }),
          ],
          "res-1",
        ),
        node(
          "Row",
          { label: "Sam", detail: "Party of 2 · Waiting" },
          [
            node("Text", { text: "Sam" }),
            node("Text", { text: "2" }),
            node("Badge", { text: "Waiting", fill: "warning" }),
          ],
          "res-2",
        ),
      ],
      "reservations-table",
    );

    const view = render(<InterfaceRenderer root={table} />);

    expect(view.getByRole("columnheader", { name: "Guest" })).toBeTruthy();
    expect(view.getByRole("columnheader", { name: "Party" })).toBeTruthy();
    expect(view.getByRole("columnheader", { name: "Status" })).toBeTruthy();
    expect(view.getByText("Lin")).toBeTruthy();
    expect(view.getByText("Sam")).toBeTruthy();

    // Filter rows locally
    const search = view.getByLabelText("Filter Reservations");
    fireEvent.change(search, { target: { value: "Waiting" } });
    expect(search).toHaveProperty("value", "Waiting");
    expect(view.queryByText("Lin")).toBeNull();
    expect(view.getByText("Sam")).toBeTruthy();

    // Clicking a row updates shared selection
    fireEvent.click(view.getByText("Sam"));
    expect(view.getByRole("status").textContent).toContain("Sam");
    expect(view.getByRole("status").textContent).toContain("Party of 2 · Waiting");

    // Non-matching query shows empty notice
    fireEvent.change(search, { target: { value: "nobody" } });
    expect(view.getByText("No matching rows")).toBeTruthy();
  });

  test("renders BarChart and LineChart from Metric children with keyboard selection", () => {
    const charts = node("Stack", {}, [
      node("BarChart", { title: "Capacity by status" }, [
        node("Metric", { label: "Available", value: 10, fill: "success" }, [], "m-avail"),
        node("Metric", { label: "Reserved", value: 8, fill: "warning" }, [], "m-res"),
        node("Metric", { label: "Occupied", value: 10, fill: "primary" }, [], "m-occ"),
      ]),
      node("LineChart", { title: "Covers per hour", stroke: "chart-2" }, [
        node("Metric", { label: "6 PM", value: 12 }, [], "h-6"),
        node("Metric", { label: "7 PM", value: 24 }, [], "h-7"),
        node("Metric", { label: "8 PM", value: 28 }, [], "h-8"),
      ]),
      node("BarChart", { title: "Empty chart" }, []),
      node("LineChart", { title: "Single point" }, [node("Metric", { label: "Now", value: 5 })]),
    ]);

    const view = render(<InterfaceRenderer root={charts} />);

    expect(view.getByRole("heading", { name: "Capacity by status" })).toBeTruthy();
    expect(view.getByRole("heading", { name: "Covers per hour" })).toBeTruthy();
    expect(view.getByText("No chart data")).toBeTruthy();

    const bar = view.getByRole("img", { name: "Capacity by status" });
    const line = view.getByRole("img", { name: "Covers per hour" });
    const selection = () =>
      view.getByRole("button", { name: "Clear selection" }).closest('[role="status"]')?.textContent;
    fireEvent.focus(bar);
    fireEvent.keyDown(bar, { key: " " });
    expect(selection()).toContain("Available");
    fireEvent.keyDown(bar, { key: "ArrowRight" });
    fireEvent.keyDown(bar, { key: "Enter" });
    expect(selection()).toContain("Reserved");
    fireEvent.focus(line);
    fireEvent.keyDown(line, { key: "ArrowRight" });
    fireEvent.keyDown(line, { key: "Enter" });
    expect(selection()).toContain("7 PM");
  });

  test("rejects unsafe URLs, HTML injection, invalid SVG geometry, and makes zero network calls", () => {
    const fetchSpy = spyOn(globalThis, "fetch");

    try {
      const payload = '<script>window.__xss = true</script><img src="https://evil.example/x.png">';
      const unsafeTree = node("Stack", {}, [
        node("Text", { text: payload }),
        node("Scene", { viewBox: "0 0 0 0; alert(1)", title: "Untrusted scene" }, [
          node("Path", {
            d: "javascript:alert(1)",
            fill: "url(https://evil.example/track.svg#x)",
          }),
          node("Rect", {
            x: 10,
            y: 10,
            width: 50,
            height: 30,
            fill: "url(https://evil.example/bg)",
            stroke: "javascript:alert(1)",
          }),
          node("Polygon", { points: "10,10; alert(1)", fill: "primary" }),
        ]),
        node("Icon", { name: "Bell", color: "url(https://evil.example/c)", label: "Safe bell" }),
      ]);

      const view = render(<InterfaceRenderer root={unsafeTree} />);

      // Script/HTML payload is rendered strictly as plain text
      expect(view.getByText(payload)).toBeTruthy();
      expect(view.container.querySelector("script")).toBeNull();
      expect(view.container.querySelector("img")).toBeNull();
      expect(view.container.querySelector("iframe")).toBeNull();
      expect(view.container.querySelector("foreignObject")).toBeNull();

      // Invalid viewBox fell back to safe default; invalid path/polygon skipped; unsafe colors stripped
      const scene = view.getByRole("img", { name: "Untrusted scene" });
      expect(scene.getAttribute("viewBox")).toBe("0 0 520 300");
      expect(scene.querySelector("path")).toBeNull();
      expect(scene.querySelector("polygon")).toBeNull();
      const rect = scene.querySelector("rect");
      expect(rect?.getAttribute("fill")).toBe("none");
      expect(rect?.getAttribute("stroke")).toBeNull();

      // Icon rejected unsafe URL color
      const bell = view.getByRole("img", { name: "Safe bell" });
      expect(bell.getAttribute("stroke")).not.toContain("evil.example");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
