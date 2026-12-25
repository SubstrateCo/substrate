import * as React from "react";

import { cn } from "cn";

const tableColumnClasses =
  "data-[align=end]:text-right data-[align=end]:tabular-nums data-[hide-below=3xl]:hidden data-[hide-below=3xl]:@3xl:table-cell data-[hide-below=4xl]:hidden data-[hide-below=4xl]:@4xl:table-cell";

const tableColumnWidths = {
  fit: "w-px",
  "w-36": "w-36",
  "w-44": "w-44",
  "w-56": "w-56",
};

function Table(props: Omit<React.ComponentProps<"table">, "className" | "style">) {
  return (
    <div data-slot="table-container" className="relative w-full overflow-auto">
      <table
        {...props}
        data-slot="table"
        className="w-full min-w-xl caption-bottom text-sm table-auto"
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

function TableRow(props: Omit<React.ComponentProps<"tr">, "className" | "style">) {
  return (
    <tr
      {...props}
      data-slot="table-row"
      className="group/row border-b transition-colors hover:bg-row-hover has-aria-expanded:bg-row-hover data-[state=selected]:bg-row-selected"
      style={undefined}
    />
  );
}

function TableHead({
  columnWidth,
  pinnedEnd,
  ...props
}: Omit<React.ComponentProps<"th">, "className" | "style"> & {
  columnWidth?: keyof typeof tableColumnWidths;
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
