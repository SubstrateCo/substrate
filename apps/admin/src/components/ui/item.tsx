import * as React from "react";

function Item(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="item"
      data-variant="default"
      data-size="default"
      {...props}
      className="group/item flex w-full flex-wrap items-center rounded-lg border border-transparent text-sm transition-colors duration-100 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [a]:transition-colors [a]:hover:bg-row-hover gap-2.5 px-3 py-2.5"
      style={undefined}
    />
  );
}

function ItemContent(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="item-content"
      {...props}
      className="flex flex-1 flex-col gap-1 [&+[data-slot=item-content]]:flex-none"
      style={undefined}
    />
  );
}

function ItemTitle(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      {...props}
      data-slot="item-title"
      className="line-clamp-1 flex w-fit items-center gap-2 text-sm leading-snug font-medium underline-offset-4"
      style={undefined}
    />
  );
}

function ItemDescription(props: Omit<React.ComponentProps<"p">, "className" | "style">) {
  return (
    <p
      {...props}
      data-slot="item-description"
      className="line-clamp-2 text-left text-sm leading-normal font-normal text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary"
      style={undefined}
    />
  );
}

export { Item, ItemContent, ItemTitle, ItemDescription };
