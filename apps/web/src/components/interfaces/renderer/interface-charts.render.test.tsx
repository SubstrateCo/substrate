import "@/components/test-support";
import type { InterfaceNode } from "@substrate/contracts/interfaces";

import { useState, type ReactNode } from "react";

import { afterEach, describe, expect, test } from "bun:test";

const { cleanup, fireEvent, render } = await import("@testing-library/react");
const { InterfaceChart } = await import("./interface-charts");
const { InterfaceRendererContext } = await import("./renderer-context");

afterEach(cleanup);

function node(
  type: InterfaceNode["type"],
  props: Record<string, string | number | boolean> = {},
  children: InterfaceNode[] = [],
  id?: string,
): InterfaceNode {
  return id ? { id, type, props, children } : { type, props, children };
}

function Harness({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<{
    id: string;
    label: string;
    detail?: string;
  } | null>(null);
  return (
    <InterfaceRendererContext.Provider
      value={{
        selected,
        select: setSelected,
        filters: {},
        setFilter: () => undefined,
      }}
    >
      {children}
      <output data-testid="selection">
        {selected ? `${selected.id}|${selected.label}|${selected.detail ?? ""}` : "none"}
      </output>
    </InterfaceRendererContext.Provider>
  );
}

describe("InterfaceCharts", () => {
  test.each([
    ["BarChart", "Bar chart", "var(--success)", "var(--chart-3)"],
    ["LineChart", "Line chart", "var(--chart-2)", "var(--chart-2)"],
    ["Sparkline", "Sparkline", "var(--chart-2)", "var(--chart-2)"],
  ] as const)(
    "%s preserves color precedence, child color policy, and default accessible label",
    (type, label, firstColor, secondColor) => {
      const chartNode = node(type, { color: "chart-3", fill: "chart-4", stroke: "chart-2" }, [
        node("Metric", { label: "First", value: 5, fill: "success" }, [], "first"),
        node("Metric", { label: "Second", value: 10 }, [], "second"),
      ]);
      const view = render(
        <Harness>
          <InterfaceChart variant={type} node={chartNode} path="root/chart" />
        </Harness>,
      );
      const chartSvg = view.getByRole("img", { name: label });
      if (type === "BarChart") {
        expect(chartSvg.querySelector(`[fill="${firstColor}"]`)).not.toBeNull();
        expect(chartSvg.querySelector(`[fill="${secondColor}"]`)).not.toBeNull();
      } else {
        expect(chartSvg.querySelector(`[stroke="${firstColor}"]`)).not.toBeNull();
        expect(chartSvg.querySelector('[stroke="var(--success)"]')).toBeNull();
      }
      fireEvent.focus(chartSvg);
      fireEvent.keyDown(chartSvg, { key: "End" });
      fireEvent.keyDown(chartSvg, { key: "Enter" });
      expect(view.getByTestId("selection").textContent).toBe("second|Second|10");
      fireEvent.keyDown(chartSvg, { key: "Escape" });
      expect(view.getByTestId("selection").textContent).toBe("none");
    },
  );

  test("renders BarChart with TanStack Charts, signed values, and full keyboard selection", () => {
    const barNode = node("BarChart", { title: "Cash flow", color: "chart-2" }, [
      node("Metric", { label: "Jan", value: -120, fill: "destructive" }, [], "m-jan"),
      node("Metric", { label: "Feb", value: 85, fill: "success" }, [], "m-feb"),
      node("Metric", { label: "Mar", value: 140, detail: "+65% MoM" }, [], "m-mar"),
    ]);

    const view = render(
      <Harness>
        <InterfaceChart variant="BarChart" node={barNode} path="root/bar" />
      </Harness>,
    );

    expect(view.getByRole("heading", { name: "Cash flow" })).toBeTruthy();
    const chartSvg = view.getByRole("img", { name: "Cash flow" });
    expect(chartSvg.tagName.toLowerCase()).toBe("svg");
    expect(chartSvg.getAttribute("aria-roledescription")).toBe("chart");
    expect(chartSvg.getAttribute("tabindex")).toBe("0");

    // Keyboard navigation: focus selects first point for inspection, ArrowRight moves, Enter commits selection.
    fireEvent.focus(chartSvg);
    fireEvent.keyDown(chartSvg, { key: "Enter" });
    expect(view.getByTestId("selection").textContent).toBe("m-jan|Jan|-120");

    fireEvent.keyDown(chartSvg, { key: "ArrowRight" });
    fireEvent.keyDown(chartSvg, { key: " " });
    expect(view.getByTestId("selection").textContent).toBe("m-feb|Feb|85");

    fireEvent.keyDown(chartSvg, { key: "End" });
    fireEvent.keyDown(chartSvg, { key: "Enter" });
    expect(view.getByTestId("selection").textContent).toBe("m-mar|Mar|+65% MoM");

    // Escape clears selection.
    fireEvent.keyDown(chartSvg, { key: "Escape" });
    expect(view.getByTestId("selection").textContent).toBe("none");

    // Standalone wrapper has card border, background, and padding.
    const wrapper = chartSvg.closest(".rounded-lg");
    expect(wrapper?.className).toContain("border-border");
    expect(wrapper?.className).toContain("bg-card");
    expect(wrapper?.className).toContain("p-3");
  });

  test("renders LineChart with node stroke/color and keyboard selection", () => {
    const lineNode = node("LineChart", { title: "Covers per hour", stroke: "chart-2" }, [
      node("Metric", { label: "6 PM", value: 12 }, [], "h-6"),
      node("Metric", { label: "7 PM", value: 24 }, [], "h-7"),
      node("Metric", { label: "8 PM", value: 28 }, [], "h-8"),
    ]);

    const view = render(
      <Harness>
        <InterfaceChart variant="LineChart" node={lineNode} path="root/line" />
      </Harness>,
    );

    expect(view.getByRole("heading", { name: "Covers per hour" })).toBeTruthy();
    const chartSvg = view.getByRole("img", { name: "Covers per hour" });
    expect(chartSvg.getAttribute("tabindex")).toBe("0");
    expect(chartSvg.innerHTML).toContain("var(--chart-2)");

    fireEvent.focus(chartSvg);
    fireEvent.keyDown(chartSvg, { key: "ArrowRight" });
    fireEvent.keyDown(chartSvg, { key: "Enter" });
    expect(view.getByTestId("selection").textContent).toBe("h-7|7 PM|24");
  });

  test("omits extra borders, background, and padding when embedded is true", () => {
    const barNode = node("BarChart", { title: "Embedded bars" }, [
      node("Metric", { label: "A", value: 10 }),
    ]);
    const emptyLineNode = node("LineChart", { title: "Embedded empty" }, []);

    const view = render(
      <Harness>
        <div data-testid="bar-slot">
          <InterfaceChart variant="BarChart" node={barNode} path="root/emb-bar" embedded />
        </div>
        <div data-testid="empty-slot">
          <InterfaceChart variant="LineChart" node={emptyLineNode} path="root/emb-empty" embedded />
        </div>
      </Harness>,
    );

    const barWrapper = view.getByTestId("bar-slot").firstElementChild;
    expect(barWrapper?.className).not.toContain("border");
    expect(barWrapper?.className).not.toContain("bg-card");
    expect(barWrapper?.className).not.toContain("p-3");

    const emptyWrapper = view.getByTestId("empty-slot").firstElementChild;
    expect(emptyWrapper?.className).not.toContain("border");
    expect(emptyWrapper?.className).not.toContain("bg-card");
    expect(emptyWrapper?.className).not.toContain("p-3");
    expect(view.getByText("No chart data")).toBeTruthy();
  });

  test("renders compact borderless full-width Sparkline with no chrome, empty state, and keyboard selection", () => {
    const sparkNode = node("Sparkline", { title: "Weekly sales", stroke: "success" }, [
      node("Metric", { label: "W1", value: 10200 }, [], "w1"),
      node("Metric", { label: "W2", value: 11850 }, [], "w2"),
      node("Metric", { label: "W3", value: 11200 }, [], "w3"),
      node("Metric", { label: "W4", value: 12450 }, [], "w4"),
    ]);
    const emptySparkNode = node("Sparkline", { title: "Empty spark" }, []);

    const view = render(
      <Harness>
        <div data-testid="spark-slot">
          <InterfaceChart variant="Sparkline" node={sparkNode} path="root/spark" />
        </div>
        <div data-testid="empty-spark-slot">
          <InterfaceChart variant="Sparkline" node={emptySparkNode} path="root/empty-spark" />
        </div>
      </Harness>,
    );

    // No visible heading chrome on Sparkline.
    expect(view.queryByRole("heading", { name: "Weekly sales" })).toBeNull();

    const sparkWrapper = view.getByTestId("spark-slot").firstElementChild;
    expect(sparkWrapper?.className).toContain("w-full");
    expect(sparkWrapper?.className).not.toContain("border");
    expect(sparkWrapper?.className).not.toContain("bg-card");

    const host = sparkWrapper?.querySelector(".ts-chart-host");
    const hostStyle = host?.getAttribute("style") ?? "";
    expect(hostStyle).toContain("height: 56px");
    expect(hostStyle).toContain("width: 100%");

    const sparkSvg = view.getByRole("img", { name: "Weekly sales" });
    expect(sparkSvg.querySelectorAll("text")).toHaveLength(0);
    expect(sparkSvg.innerHTML).toContain("var(--success)");

    // Keyboard selection works on Sparkline too.
    fireEvent.focus(sparkSvg);
    fireEvent.keyDown(sparkSvg, { key: "End" });
    fireEvent.keyDown(sparkSvg, { key: "Enter" });
    expect(view.getByTestId("selection").textContent).toBe("w4|W4|12450");

    // Empty state is compact, borderless, full width.
    const emptySpark = view.getByRole("img", { name: "Empty spark: No chart data" });
    expect(emptySpark.textContent).toBe("No chart data");
    expect(emptySpark.className).toContain("h-14");
    expect(emptySpark.className).toContain("w-full");
    expect(emptySpark.className).not.toContain("border");
  });
});
