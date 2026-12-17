import * as React from "react";

import { Command as CommandPrimitive } from "cmdk";
import { cn } from "cn";
import { SearchIcon } from "lucide-react";

function Command({
  viewport = "default",
  itemSize = "default",
  touchTarget,
  ...props
}: Omit<React.ComponentProps<typeof CommandPrimitive>, "className" | "style"> & {
  viewport?: "default" | "expanded" | "fill";
  itemSize?: "default" | "touch";
  touchTarget?: "medium";
}) {
  return (
    <CommandPrimitive
      data-slot="command"
      {...props}
      data-viewport={viewport}
      data-item-size={itemSize}
      data-touch-target={touchTarget}
      className="group/command flex min-h-0 w-full min-w-0 flex-col rounded-xl bg-popover text-popover-foreground"
      style={undefined}
    />
  );
}

function CommandInput({
  children,
  ...props
}: Omit<React.ComponentProps<typeof CommandPrimitive.Input>, "className" | "style"> & {
  children?: React.ReactNode;
}) {
  return (
    <div
      data-slot="command-input-wrapper"
      className="flex h-10 min-w-0 shrink-0 items-center gap-2 rounded-lg border border-input bg-background px-3 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20"
    >
      <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <CommandPrimitive.Input
        data-slot="command-input"
        {...props}
        className={cn(
          "h-full w-full min-w-0 bg-transparent text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        )}
        style={undefined}
      />
      {children}
    </div>
  );
}

function CommandList(
  props: Omit<React.ComponentProps<typeof CommandPrimitive.List>, "className" | "style">,
) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      {...props}
      className={cn(
        "no-scrollbar min-h-0 scroll-py-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none group-data-[viewport=default]/command:max-h-72 group-data-[viewport=expanded]/command:max-h-80 group-data-[viewport=fill]/command:max-h-none group-data-[viewport=fill]/command:flex-1",
      )}
      style={undefined}
    />
  );
}

function CommandEmpty({
  ...props
}: Omit<React.ComponentProps<typeof CommandPrimitive.Empty>, "className" | "style">) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      {...props}
      className={cn("px-2 py-8 text-center text-sm wrap-anywhere text-muted-foreground")}
      style={undefined}
    />
  );
}

function CommandGroup({
  ...props
}: Omit<React.ComponentProps<typeof CommandPrimitive.Group>, "className" | "style">) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      {...props}
      className={cn(
        "overflow-hidden p-1 text-foreground **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:py-2 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-muted-foreground",
      )}
      style={undefined}
    />
  );
}

function CommandItem(
  props: Omit<React.ComponentProps<typeof CommandPrimitive.Item>, "className" | "style">,
) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      {...props}
      className={cn(
        "group-data-[item-size=touch]/command:min-h-11 group-data-[touch-target=medium]/command:max-sm:min-h-11",
        "group/command-item relative flex min-w-0 cursor-default items-center gap-2 rounded-lg px-2 py-1.5 text-sm wrap-anywhere outline-none select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-row-highlight [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
      )}
      style={undefined}
    />
  );
}

export { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem };
