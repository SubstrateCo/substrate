import "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("./chart", () => ({ Sparkline: () => null }));
const { MetricView } = await import("./components");
const { formatValue } = await import("./format");

test.each([
  { value: 1200, decimals: undefined, expected: 0 },
  { value: 0, decimals: undefined, expected: 0 },
  { value: 1200.5, decimals: undefined, expected: undefined },
  { value: 1200, decimals: 3, expected: 3 },
])(
  "a currency metric preserves its explicit precision for $value and $decimals decimals",
  ({ value, decimals, expected }) => {
    const ui = render(
      <MetricView
        element={{
          type: "Metric",
          props: { label: "Revenue", value, format: "currency", currency: "USD", decimals },
        }}
        emit={() => {}}
        on={() => ({ emit: () => {}, shouldPreventDefault: false, bound: false })}
      />,
    );
    try {
      expect(
        ui.getByText(formatValue(value, "currency", { currency: "USD", decimals: expected })),
      ).toBeDefined();
    } finally {
      ui.unmount();
    }
  },
);
