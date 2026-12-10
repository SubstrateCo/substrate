import { chartTooltipContent } from "./chart-tooltip";
import { expect, test } from "bun:test";

const props = { x: "day", series: [{ key: "total", label: "Token usage" }] };
const point = { datum: { x: "2026-12-03", series: "Token usage", value: 574_957_192 } };

test("daily total tooltips name the date and series and keep the exact count", () => {
  expect(chartTooltipContent(props, [point])).toEqual({
    rows: [
      { label: "Date", value: "Dec 3, 2026" },
      { label: "Token usage", value: "574,957,192" },
    ],
  });
});

test("an explicit category label overrides date detection", () => {
  expect(chartTooltipContent({ ...props, xLabel: "Billing date" }, [point]).rows[0]).toEqual({
    label: "Billing date",
    value: "Dec 3, 2026",
  });
});

test("non-date categories and unlabelled series use readable field names", () => {
  expect(
    chartTooltipContent({ x: "account_region", series: [{ key: "totalTokens" }] }, [
      { datum: { x: "Europe", series: "totalTokens", value: 12 } },
    ]),
  ).toEqual({
    rows: [
      { label: "Account region", value: "Europe" },
      { label: "Total tokens", value: "12" },
    ],
  });
});

test("grouped tooltips retain each series, colour, active point and currency format", () => {
  const won = { datum: { x: "W1", series: "Won", value: 1200 }, color: "blue" };
  const lost = { datum: { x: "W1", series: "Lost", value: 12.5 }, color: "red" };
  expect(
    chartTooltipContent(
      {
        x: "week",
        series: [
          { key: "won", label: "Won" },
          { key: "lost", label: "Lost" },
        ],
        format: "currency",
        currency: "USD",
      },
      [won, lost],
      1,
    ),
  ).toEqual({
    title: "Week: W1",
    rows: [
      { label: "Won", value: "$1,200", color: "blue", active: false },
      { label: "Lost", value: "$12.50", color: "red", active: true },
    ],
  });
});

test("a sparse multi-series category names the series that has a value and preserves percent", () => {
  expect(
    chartTooltipContent(
      {
        x: "week",
        series: [
          { key: "won", label: "Won" },
          { key: "lost", label: "Lost" },
        ],
        format: "percent",
      },
      [{ datum: { x: "W2", series: "Lost", value: 0.125 } }],
    ).rows[1],
  ).toEqual({ label: "Lost", value: "13%" });
});
