import * as React from "react";

import { cn } from "cn";
import { MoreHorizontalIcon } from "lucide-react";

function Pagination({ ...props }: Omit<React.ComponentProps<"nav">, "className" | "style">) {
  return (
    <nav
      aria-label="pagination"
      data-slot="pagination"
      {...props}
      className={cn("mx-auto flex w-full justify-center")}
      style={undefined}
    />
  );
}

function PaginationContent({ ...props }: Omit<React.ComponentProps<"ul">, "className" | "style">) {
  return (
    <ul
      data-slot="pagination-content"
      {...props}
      className={cn("flex items-center gap-0.5")}
      style={undefined}
    />
  );
}

function PaginationItem({
  visibility = "always",
  ...props
}: Omit<React.ComponentProps<"li">, "className" | "style"> & {
  visibility?: "always" | "compact" | "expanded";
}) {
  return (
    <li
      data-slot="pagination-item"
      {...props}
      className={cn(
        visibility === "compact" && "@min-[28rem]:hidden",
        visibility === "expanded" && "hidden @min-[28rem]:block",
      )}
      style={undefined}
    />
  );
}

function PaginationEllipsis({
  ...props
}: Omit<React.ComponentProps<"span">, "className" | "style">) {
  return (
    <span
      aria-hidden
      data-slot="pagination-ellipsis"
      {...props}
      className={cn("flex size-8 items-center justify-center [&_svg:not([class*='size-'])]:size-4")}
      style={undefined}
    >
      <MoreHorizontalIcon />
      <span className="sr-only">More pages</span>
    </span>
  );
}

export { Pagination, PaginationContent, PaginationEllipsis, PaginationItem };
