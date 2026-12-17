import { cva } from "class-variance-authority";

function Empty(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="empty"
      {...props}
      className="flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-none border-dashed p-6 text-center text-balance text-foreground"
      style={undefined}
    />
  );
}

function EmptyHeader(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="empty-header"
      {...props}
      className="flex max-w-sm flex-col items-center gap-2"
      style={undefined}
    />
  );
}

const emptyMediaVariants = cva(
  "mb-2 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        icon: "text-foreground",
        error: "text-destructive",
      },
    },
  },
);

function EmptyMedia({
  variant,
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> & { variant: "icon" | "error" }) {
  return (
    <div
      data-slot="empty-icon"
      data-variant={variant}
      {...props}
      className={emptyMediaVariants({ variant })}
      style={undefined}
    />
  );
}

function EmptyTitle(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="empty-title"
      {...props}
      className="font-heading text-sm font-medium"
      style={undefined}
    />
  );
}

function EmptyDescription(props: Omit<React.ComponentProps<"p">, "className" | "style">) {
  return (
    <div
      data-slot="empty-description"
      {...props}
      className="text-sm/relaxed wrap-break-word text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary"
      style={undefined}
    />
  );
}

function EmptyContent(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="empty-content"
      {...props}
      className="flex w-full max-w-sm min-w-0 flex-col items-center gap-2.5 text-sm text-balance"
      style={undefined}
    />
  );
}

export { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyContent, EmptyMedia };
