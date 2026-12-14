import "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

let formatTick: (value: number) => string = () => "";
const charts = await import("@tanstack/charts");
await mock.module("@tanstack/charts", () => ({
  ...charts,
  defineChart: (definition: {
    scales: { y: { axis: { ticks: { format: (value: number) => string } } } };
  }) => {
    formatTick = definition.scales.y.axis.ticks.format;
    return definition;
  },
}));
await mock.module("@tanstack/charts/react", () => ({ Chart: () => <p>Chart surface</p> }));
const { ChartView } = await import("./chart");

test.each([
  { value: 4, format: "number" as const, stack: "stacked" as const, fractionalLabel: false },
  { value: 4.5, format: "number" as const, stack: "stacked" as const, fractionalLabel: true },
  { value: 4, format: "number" as const, stack: "percent" as const, fractionalLabel: true },
  { value: 4, format: "percent" as const, stack: "stacked" as const, fractionalLabel: true },
])(
  "chart tick policy preserves fractional labels for $value/$format/$stack only when meaningful",
  ({ value, format, stack, fractionalLabel }) => {
    const ui = render(
      <ChartView
        element={{
          type: "Chart",
          props: {
            type: "bar",
            x: "day",
            rows: [{ day: "Monday", value }],
            series: [{ key: "value" }],
            format,
            stack,
          },
        }}
        emit={() => {}}
        on={() => ({ emit: () => {}, bound: false, shouldPreventDefault: false })}
      />,
    );
    try {
      expect(formatTick(0.5) !== "").toBe(fractionalLabel);
      expect(formatTick(1)).not.toBe("");
    } finally {
      ui.unmount();
    }
  },
);
