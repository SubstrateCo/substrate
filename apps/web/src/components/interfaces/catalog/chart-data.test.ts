import { barListItems, chartPoints, chartSlices, seriesColors } from "./chart-data";
import { expect, test } from "bun:test";

test("a wide row becomes one point per series, and a missing number leaves a gap", () => {
  const rows = [
    { week: "W1", won: 4, lost: 2 },
    { week: "W2", won: "n/a", lost: 3 },
    { week: null, won: 9, lost: 9 },
  ];
  expect(chartPoints(rows, "week", [{ key: "won", label: "Won" }, { key: "lost" }])).toEqual([
    { x: "W1", series: "Won", value: 4 },
    { x: "W1", series: "lost", value: 2 },
    { x: "W2", series: "lost", value: 3 },
  ]);
});

test("state that is not a list of rows charts nothing", () => {
  expect(chartPoints(undefined, "week", [{ key: "won" }])).toEqual([]);
  expect(chartSlices({ rows: [] }, "stage", "value")).toEqual([]);
  expect(barListItems("loading", "stage", "value")).toEqual([]);
});

test("slices add up repeated labels, sort largest first and merge the tail into Other", () => {
  const rows = [
    { stage: "A", value: 1 },
    { stage: "B", value: 10 },
    { stage: "C", value: 5 },
    { stage: "A", value: 3 },
    { stage: "D", value: 2 },
    { stage: "E", value: -4 },
  ];
  expect(chartSlices(rows, "stage", "value", 2)).toEqual([
    { label: "B", value: 10 },
    { label: "C", value: 5 },
    { label: "Other", value: 6 },
  ]);
});

test("a bar list keeps row order and sizes each bar against the largest value", () => {
  expect(
    barListItems(
      [
        { stage: "Proposal", value: 200 },
        { stage: "Lost", value: -50 },
        { stage: "Discovery", value: 50 },
      ],
      "stage",
      "value",
    ),
  ).toEqual([
    { label: "Proposal", value: 200, share: 1 },
    { label: "Lost", value: -50, share: 0 },
    { label: "Discovery", value: 50, share: 0.25 },
  ]);
});

test("a series keeps its own colour and the others take the palette in order", () => {
  expect(seriesColors([{}, { color: "chart-5" }, {}])).toEqual(["chart-1", "chart-5", "chart-3"]);
});
