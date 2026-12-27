import type { AppTablePagination } from "./app-table";
import { renderCounter } from "@/components/test-support";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";
import { Table2 } from "lucide-react";

const { AppTable, createAppColumnHelper } = await import("@/components/data-table");
const { TooltipProvider } = await import("@/components/ui/tooltip");

type Row = { id: string; name: string; owner: string; stage: string };
const cells = renderCounter();

/** A cell that counts its renders by row. */
function CountedCell({ row }: { row: Row }) {
  cells.hit(row.id);
  return <span>{row.name}</span>;
}

const helper = createAppColumnHelper<Row>();
const columns = helper.columns(
  (["name", "owner", "stage"] as const).map((key) =>
    helper.accessor(key, { id: key, cell: ({ row }) => <CountedCell row={row.original} /> }),
  ),
);
const rows: Row[] = Array.from({ length: 20 }, (_, index) => ({
  id: `r${index}`,
  name: `Row ${index}`,
  owner: "Sam",
  stage: "Open",
}));

function Table({
  data,
  pagination,
  fetching,
}: {
  data: Row[];
  pagination?: AppTablePagination;
  fetching?: boolean;
}) {
  return (
    <TooltipProvider>
      <AppTable
        name="rows"
        columns={columns}
        data={data}
        getRowId={(row) => row.id}
        pagination={pagination}
        fetching={fetching}
        empty={{ title: "No rows", icon: Table2 }}
      />
    </TooltipProvider>
  );
}

test("patching one row of 20 renders its 3 cells, not 60", () => {
  const view = render(<Table data={rows} />);
  expect(cells.total()).toBe(60);
  cells.reset();

  const patched = rows.map((row) => (row.id === "r7" ? { ...row, name: "Renamed" } : row));
  act(() => view.rerender(<Table data={patched} />));
  expect(cells.counts()).toEqual({ r7: 3 });
  expect(view.getAllByText("Renamed")).toHaveLength(3);
  view.unmount();
});

test("client tables keep numbered pages and change the visible rows", () => {
  const view = render(<Table data={rows} pagination={{ mode: "client", pageSize: 10 }} />);
  try {
    expect(view.getAllByText("Row 0")).toHaveLength(3);
    expect(view.queryByText("Row 10")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Go to page 2" }));
    expect(view.getAllByText("Row 10")).toHaveLength(3);
    expect(view.queryByText("Row 0")).toBeNull();
    expect(view.getByRole("button", { name: "Go to page 2" }).getAttribute("aria-current")).toBe(
      "page",
    );
  } finally {
    view.unmount();
  }
});

test("server tables keep cursor navigation and disable it while fetching", () => {
  const onPageChange = mock((_pageIndex: number) => {});
  const pagination: AppTablePagination = {
    mode: "server",
    pageIndex: 1,
    pageSize: 20,
    hasNextPage: true,
    onPageChange,
  };
  const view = render(<Table data={rows} pagination={pagination} />);
  try {
    expect(view.getByText("Page 2")).toBeTruthy();
    expect(view.queryByRole("button", { name: "Go to page 2" })).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Previous page" }));
    fireEvent.click(view.getByRole("button", { name: "Next page" }));
    expect(onPageChange.mock.calls).toEqual([[0], [2]]);
    view.rerender(<Table data={rows} pagination={pagination} fetching />);
    expect(view.getByRole("button", { name: "Previous page" }).hasAttribute("disabled")).toBe(true);
    expect(view.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(true);
  } finally {
    view.unmount();
  }
});

test("fit-sized tables keep the pager with rows but hide it for an empty first page", () => {
  const pagination: AppTablePagination = {
    mode: "server",
    pageIndex: 0,
    pageSize: 20,
    hasNextPage: false,
    onPageChange: () => {},
    onFitPageSize: () => {},
  };
  const view = render(<Table data={rows} pagination={pagination} />);
  try {
    expect(view.getByRole("navigation", { name: "rows pagination" })).toBeTruthy();
    expect(view.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(true);
    view.rerender(<Table data={[]} pagination={pagination} />);
    expect(view.getByText("No rows")).toBeTruthy();
    expect(view.queryByRole("navigation", { name: "rows pagination" })).toBeNull();
  } finally {
    view.unmount();
  }
});
