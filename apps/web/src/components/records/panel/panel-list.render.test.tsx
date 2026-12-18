import "@/components/test-support";
import { useState } from "react";

import { fireEvent, render } from "@testing-library/react";
import { expect, test } from "bun:test";

const { PanelList } = await import("./panel-list");
const { Button } = await import("@/components/ui/button");

function List({
  paged = false,
  rows = [1, 2, 3, 4, 5, 6, 7],
}: {
  paged?: boolean;
  rows?: number[];
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <PanelList
      rows={rows}
      expanded={expanded}
      onExpandedChange={paged ? undefined : setExpanded}
      more={<Button type="button">Load older entries</Button>}
    >
      {(visible) => (
        <ol>
          {visible.map((row) => (
            <li key={row}>{row}</li>
          ))}
        </ol>
      )}
    </PanelList>
  );
}

test("panel list keeps older entries and pagination hidden until expanded", () => {
  const view = render(<List />);
  try {
    expect(view.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    expect(view.queryByRole("button", { name: "Load older entries" })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Show 2 more" }));
    expect(view.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
    ]);
    expect(view.getByRole("button", { name: "Load older entries" })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Show less" }));
    expect(view.getAllByRole("listitem")).toHaveLength(5);
    expect(view.queryByRole("button", { name: "Load older entries" })).toBeNull();
  } finally {
    view.unmount();
  }
});

test("panel list does not truncate a cursor page with local disclosure disabled", () => {
  const view = render(<List paged />);
  try {
    expect(view.getAllByRole("listitem")).toHaveLength(7);
    expect(view.queryByRole("button", { name: "Show 2 more" })).toBeNull();
    expect(view.getByRole("button", { name: "Load older entries" })).toBeTruthy();
  } finally {
    view.unmount();
  }
});

test("panel list exposes pagination for a short list without a disclosure control", () => {
  const view = render(<List rows={[1, 2, 3]} />);
  try {
    expect(view.getAllByRole("listitem")).toHaveLength(3);
    expect(view.queryByRole("button", { name: /Show/ })).toBeNull();
    expect(view.getByRole("button", { name: "Load older entries" })).toBeTruthy();
  } finally {
    view.unmount();
  }
});
