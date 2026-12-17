import * as React from "react";

import { cn } from "cn";

const tableColumnClasses =
  "data-[align=end]:text-right data-[align=end]:tabular-nums data-[hide-below=3xl]:hidden data-[hide-below=3xl]:@3xl:table-cell data-[hide-below=4xl]:hidden data-[hide-below=4xl]:@4xl:table-cell";

export type TableColumnWidth =
  | "fit"
  | "fill"
  | "w-20"
  | "w-24"
  | "w-25"
  | "w-28"
  | "w-36"
  | "w-44"
  | "w-56"
  | "w-[15%]"
  | "w-32 @min-[1081px]:w-64";

const tableColumnWidths: Record<TableColumnWidth, string> = {
  fit: "w-px",
  fill: "w-full",
  "w-20": "w-20",
  "w-24": "w-24",
  "w-25": "w-25",
  "w-28": "w-28",
  "w-36": "w-36",
  "w-44": "w-44",
  "w-56": "w-56",
  "w-[15%]": "w-[15%]",
  "w-32 @min-[1081px]:w-64": "w-32 @min-[1081px]:w-64",
};

function Table({
  layout = "default",
  columnSizing = "auto",
  ...props
}: Omit<React.ComponentProps<"table">, "className" | "style"> & {
  layout?: "default" | "ledger";
  columnSizing?: "auto" | "fixed";
}) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-auto"
      role={layout === "ledger" ? "region" : undefined}
      tabIndex={layout === "ledger" ? 0 : undefined}
      aria-label={layout === "ledger" ? `Scrollable ${props["aria-label"]} table` : undefined}
    >
      <table
        {...props}
        data-slot="table"
        className={cn(
          "w-full caption-bottom",
          layout !== "ledger" && "min-w-xl text-sm",
          columnSizing === "fixed" ? "table-fixed" : "table-auto",
          layout === "ledger" && [
            "min-w-207.5 border-separate border-spacing-0 text-compact",
            "[&_:is(th,td)]:border-r [&_:is(th,td)]:border-b [&_:is(th,td)]:border-r-border/60 [&_:is(th,td)]:px-2.5 [&_:is(th,td):last-child]:border-r-0 [&_tbody_tr:last-child_td]:border-b-0",
            "[&_th]:sticky [&_th]:top-0 [&_th]:z-2 [&_th]:bg-sidebar [&_th:first-child]:left-0 [&_th:first-child]:z-3 [&_th[aria-sort=ascending]]:text-foreground [&_th[aria-sort=descending]]:text-foreground",
            "[&_tbody_tr]:bg-card [&_tbody_tr:focus-within]:bg-inset [&_tbody_tr:hover]:bg-inset [&_tbody_tr:nth-child(even)]:bg-surface [&_tbody_tr[data-state=selected]]:bg-row-selected [&_tbody_tr[data-state=selected]]:text-row-selected-foreground",
            "[&_tbody_td]:h-9 [&_tbody_td]:bg-inherit [&_tbody_td]:py-0 [&_tbody_td:first-child]:sticky [&_tbody_td:first-child]:left-0 [&_tbody_td:first-child]:z-1 [&_tbody_tr[data-state=selected]_td:first-child]:before:absolute [&_tbody_tr[data-state=selected]_td:first-child]:before:inset-y-0 [&_tbody_tr[data-state=selected]_td:first-child]:before:left-0 [&_tbody_tr[data-state=selected]_td:first-child]:before:w-0.75 [&_tbody_tr[data-state=selected]_td:first-child]:before:bg-primary",
            "@max-[520px]:[&_tbody_td]:h-10 @max-[650px]:[&_th:first-child]:w-48 @max-[375px]:[&_th:first-child]:w-36",
          ],
        )}
        style={undefined}
      />
    </div>
  );
}

function TableHeader(props: Omit<React.ComponentProps<"thead">, "className" | "style">) {
  return (
    <thead {...props} data-slot="table-header" className="[&_tr]:border-b" style={undefined} />
  );
}

function TableBody(props: Omit<React.ComponentProps<"tbody">, "className" | "style">) {
  return (
    <tbody
      {...props}
      data-slot="table-body"
      className="[&_tr:last-child]:border-0"
      style={undefined}
    />
  );
}

function TableRow({ onClick, ...props }: Omit<React.ComponentProps<"tr">, "className" | "style">) {
  return (
    <tr
      {...props}
      data-slot="table-row"
      className={cn(
        "group/row border-b transition-colors hover:bg-row-hover has-aria-expanded:bg-row-hover data-[state=selected]:bg-row-selected",
        onClick && "cursor-pointer",
      )}
      style={undefined}
      onClick={onClick}
    />
  );
}

function TableHead({
  columnWidth,
  pinnedEnd,
  ...props
}: Omit<React.ComponentProps<"th">, "className" | "style"> & {
  columnWidth?: TableColumnWidth;
  pinnedEnd?: boolean;
}) {
  return (
    <th
      {...props}
      data-slot="table-head"
      className={cn(
        "h-9 px-3 text-left align-middle text-xs font-medium whitespace-nowrap text-muted-foreground has-[[role=checkbox]]:pr-0",
        tableColumnClasses,
        columnWidth && tableColumnWidths[columnWidth],
        pinnedEnd && "sticky end-0 z-10 border-s bg-background",
      )}
      style={undefined}
    />
  );
}

function TableCell({
  pinnedEnd,
  ...props
}: Omit<React.ComponentProps<"td">, "className" | "style"> & {
  pinnedEnd?: boolean;
}) {
  return (
    <td
      {...props}
      data-slot="table-cell"
      className={cn(
        "px-3 py-2 align-middle whitespace-nowrap has-[[role=checkbox]]:pr-0 data-controls:py-1",
        tableColumnClasses,
        pinnedEnd && "sticky end-0 z-10 border-s bg-background",
      )}
      style={undefined}
    />
  );
}

export { Table, TableHeader, TableBody, TableHead, TableRow, TableCell };
