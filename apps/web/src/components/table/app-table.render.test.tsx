import { isCompiled, renderCounter } from "@/components/test-support";
import { act, render } from "@testing-library/react";
import { expect, test } from "bun:test";
import { Table2 } from "lucide-react";

const { AppTable, createAppColumnHelper } = await import("@/components/table");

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

function Table({ data, selectedRowId }: { data: Row[]; selectedRowId?: string }) {
  return (
    <AppTable
      name="rows"
      columns={columns}
      data={data}
      getRowId={(row) => row.id}
      selectedRowId={selectedRowId}
      empty={{ title: "No rows", icon: Table2 }}
    />
  );
}

test("the table is the compiled production component", () => {
  expect(isCompiled(AppTable)).toBe(true);
});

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

test("selecting a row renders that row and the one it replaces", () => {
  cells.reset();
  const view = render(<Table data={rows} selectedRowId="r1" />);
  cells.reset();
  act(() => view.rerender(<Table data={rows} selectedRowId="r2" />));
  expect(cells.counts()).toEqual({ r1: 3, r2: 3 });
  view.unmount();
});
