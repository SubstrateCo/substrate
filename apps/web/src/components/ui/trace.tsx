import * as React from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";

function Trace({ ...props }: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="trace"
      {...props}
      className={cn(
        "flex w-full min-w-0 flex-col gap-2 *:has-[>[data-slot=trace-line]]:flex *:has-[>[data-slot=trace-line]]:w-fit *:has-[>[data-slot=trace-line]]:max-w-full *:has-[>[data-slot=trace-line]]:min-w-0 *:has-[>[data-slot=trace-line]]:rounded-md *:has-[>[data-slot=trace-line]]:text-left *:has-[>[data-slot=trace-line]]:outline-none *:has-[>[data-slot=trace-line]]:focus-visible:ring-3 *:has-[>[data-slot=trace-line]]:focus-visible:ring-ring/50",
      )}
      style={undefined}
    />
  );
}

function TraceLine({
  status,
  ...props
}: Omit<React.ComponentProps<"span">, "className" | "style"> & {
  status?: "running" | "error" | "pending";
}) {
  return (
    <span
      data-slot="trace-line"
      data-status={status}
      {...props}
      className={cn(
        "flex w-fit max-w-full min-w-0 items-center gap-2 text-sm text-muted-foreground transition-colors in-[a,button]:cursor-pointer in-[a:hover,button:hover]:text-foreground data-[status=error]:text-destructive data-[status=error]:in-[a:hover,button:hover]:text-destructive data-[status=pending]:opacity-60 data-[status=running]:*:data-[slot=trace-title]:shimmer",
      )}
      style={undefined}
    />
  );
}

function TraceIcon(props: Omit<React.ComponentProps<"span">, "className" | "style">) {
  return (
    <span
      {...props}
      data-slot="trace-icon"
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [[data-slot=trace-title]~&]:-ml-1",
      )}
      style={undefined}
    />
  );
}

function TraceTitle({ ...props }: Omit<React.ComponentProps<"span">, "className" | "style">) {
  return (
    <span
      data-slot="trace-title"
      {...props}
      className={cn("min-w-0 truncate motion-reduce:shimmer-none")}
      style={undefined}
    />
  );
}

function TraceDescription({ ...props }: Omit<React.ComponentProps<"span">, "className" | "style">) {
  return (
    <span
      data-slot="trace-description"
      {...props}
      className={cn("shrink-0 text-muted-foreground/70 tabular-nums")}
      style={undefined}
    />
  );
}

function TraceCollapsible({
  children,
  ...props
}: Omit<React.ComponentProps<typeof Collapsible>, "asChild" | "open" | "className" | "style"> &
  (
    | { open?: undefined }
    | {
        open: boolean;
        onOpenChange: NonNullable<React.ComponentProps<typeof Collapsible>["onOpenChange"]>;
      }
  )) {
  return (
    <Collapsible data-slot="trace-collapsible" {...props} asChild>
      <div className="flex w-full min-w-0 flex-col">{children}</div>
    </Collapsible>
  );
}

function TraceCollapsibleTrigger({
  children,
  type = "button",
  ...props
}: Omit<React.ComponentProps<typeof CollapsibleTrigger>, "asChild" | "className" | "style">) {
  return (
    <CollapsibleTrigger
      data-slot="trace-collapsible-trigger"
      {...props}
      asChild
    >
      <button
        type={type}
        className={cn(
          "group/trace-collapsible-trigger flex w-fit max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md text-left text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 has-[[data-status=error]]:text-destructive",
        )}
      >
        {children}
        <TraceIcon>
          <ChevronRightIcon className="transition-transform group-aria-expanded/trace-collapsible-trigger:rotate-90" />
        </TraceIcon>
      </button>
    </CollapsibleTrigger>
  );
}

function TraceCollapsibleContent({
  children,
  ...props
}: Omit<React.ComponentProps<typeof CollapsibleContent>, "asChild" | "className" | "style">) {
  return (
    <CollapsibleContent
      data-slot="trace-collapsible-content"
      {...props}
      asChild
    >
      <div
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- Upstream shadcn Trace maps Radix's measured collapsible height to its accordion animation variable.
        className="min-w-0 overflow-hidden duration-200 [--radix-accordion-content-height:var(--radix-collapsible-content-height)] data-open:animate-accordion-down data-closed:animate-accordion-up"
      >
        <div
          data-slot="trace-collapsible-content-inner"
          className={cn(
            // oxlint-disable-next-line shadcn/no-arbitrary-values -- Upstream Trace offsets the theme spacing token by its one-pixel connector border.
            "mt-2 mb-1 ml-[calc(--spacing(2)-1px)] min-w-0 border-l pr-1 pl-4 leading-relaxed wrap-break-word text-muted-foreground",
          )}
        >
          {children}
        </div>
      </div>
    </CollapsibleContent>
  );
}

export {
  Trace,
  TraceLine,
  TraceIcon,
  TraceTitle,
  TraceDescription,
  TraceCollapsible,
  TraceCollapsibleTrigger,
  TraceCollapsibleContent,
};
