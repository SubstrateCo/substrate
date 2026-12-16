import * as React from "react";

function Card(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="card"
      data-size="default"
      {...props}
      className="group/card flex flex-col gap-6 overflow-hidden rounded-xl border border-border bg-card py-6 text-sm text-card-foreground has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl"
      style={undefined}
    />
  );
}

function CardHeader(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="card-header"
      {...props}
      className="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-6 has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-6"
      style={undefined}
    />
  );
}

function CardTitle(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="card-title"
      {...props}
      className="font-heading text-base leading-snug font-medium"
      style={undefined}
    />
  );
}

function CardDescription(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="card-description"
      {...props}
      className="text-sm text-muted-foreground"
      style={undefined}
    />
  );
}

function CardContent(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return <div data-slot="card-content" {...props} className="px-6" style={undefined} />;
}

export { Card, CardHeader, CardTitle, CardDescription, CardContent };
