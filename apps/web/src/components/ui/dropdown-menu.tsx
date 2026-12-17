import * as React from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";

function DropdownMenu({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function DropdownMenuTrigger({
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>, "className" | "style">) {
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
      className={undefined}
      style={undefined}
    />
  );
}

const dropdownMenuContentVariants = cva(
  "z-50 max-h-(--radix-dropdown-menu-content-available-height) max-w-80 min-w-44 origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-floating ring-1 ring-foreground/10 duration-150 ease-out data-[state=closed]:overflow-hidden data-open:animate-in data-open:fade-in-0 data-open:zoom-in-97 data-closed:animate-out data-closed:duration-100 data-closed:fade-out-0 data-closed:zoom-out-97",
  {
    variants: {
      width: {
        default: "w-max",
        trigger: "w-(--radix-dropdown-menu-trigger-width) min-w-0",
        wide: "w-80 max-w-sm",
      },
    },
    defaultVariants: { width: "default" },
  },
);

function DropdownMenuContent({
  width = "default",
  align = "start",
  sideOffset = 4,
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuPrimitive.Content>, "className" | "style"> &
  VariantProps<typeof dropdownMenuContentVariants>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        align={align}
        {...props}
        className={cn(dropdownMenuContentVariants({ width }))}
        style={undefined}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

const dropdownMenuItemVariants = cva(
  "group/dropdown-menu-item relative flex cursor-default items-center rounded-md text-sm whitespace-nowrap outline-hidden select-none max-md:pointer-coarse:min-h-11 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "gap-1.5 px-1.5 py-1 focus:bg-accent focus:text-accent-foreground focus:**:text-accent-foreground",
        destructive:
          "gap-1.5 px-1.5 py-1 text-destructive focus:bg-destructive/10 focus:text-destructive dark:focus:bg-destructive/20 *:[svg]:text-destructive",
        workspace: "gap-3 px-2 py-2 focus:bg-muted aria-[current=true]:opacity-100",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function DropdownMenuItem({
  variant = "default",
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuPrimitive.Item>, "className" | "style"> &
  VariantProps<typeof dropdownMenuItemVariants>) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-variant={variant}
      {...props}
      className={cn(dropdownMenuItemVariants({ variant }))}
      style={undefined}
    />
  );
}

function DropdownMenuRadioGroup({
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>, "className" | "style">) {
  return (
    <DropdownMenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
      className={undefined}
      style={undefined}
    />
  );
}

function DropdownMenuRadioItem({
  children,
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem>, "className" | "style">) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      {...props}
      className={cn(
        "relative flex cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm whitespace-nowrap outline-hidden select-none focus:bg-accent focus:text-accent-foreground focus:**:text-accent-foreground max-md:pointer-coarse:min-h-11 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
      )}
      style={undefined}
    >
      <span
        className="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  );
}

function DropdownMenuLabel({
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuPrimitive.Label>, "className" | "style">) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      {...props}
      className={cn("px-1.5 py-1 text-xs font-medium text-muted-foreground")}
      style={undefined}
    />
  );
}

function DropdownMenuSeparator({
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuPrimitive.Separator>, "className" | "style">) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      {...props}
      className={cn("-mx-1 my-1 h-px bg-border")}
      style={undefined}
    />
  );
}

function DropdownMenuSub({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />;
}

function DropdownMenuSubTrigger({
  children,
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger>, "className" | "style">) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      {...props}
      className={cn(
        "flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm whitespace-nowrap outline-hidden select-none focus:bg-accent focus:text-accent-foreground focus:**:text-accent-foreground max-md:pointer-coarse:min-h-11 data-open:bg-accent data-open:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
      )}
      style={undefined}
    >
      {children}
      <ChevronRightIcon className="ml-auto" />
    </DropdownMenuPrimitive.SubTrigger>
  );
}

function DropdownMenuSubContent({
  ...props
}: Omit<React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>, "className" | "style">) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.SubContent
        data-slot="dropdown-menu-sub-content"
        {...props}
        className={cn(
          "z-50 max-h-(--radix-dropdown-menu-content-available-height) w-max max-w-80 min-w-44 origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-floating ring-1 ring-foreground/10 duration-150 ease-out data-[state=closed]:overflow-hidden data-open:animate-in data-open:fade-in-0 data-open:zoom-in-97 data-closed:animate-out data-closed:duration-100 data-closed:fade-out-0 data-closed:zoom-out-97",
        )}
        style={undefined}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
};
