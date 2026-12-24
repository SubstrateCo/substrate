import { cva } from "class-variance-authority";

const mutedVariant =
  "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground";
const standardSize =
  "gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2";
const smallIconSize = "rounded-md in-data-[slot=button-group]:rounded-lg";
const compactSize = "gap-1 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5";
const smallSize = "px-2.5 [&_svg:not([class*='size-'])]:size-3.5";

export const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition duration-150 ease-out outline-none select-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-97 disabled:pointer-events-none disabled:opacity-50 has-data-[slot=button-badge]:relative aria-busy:relative aria-invalid:border-destructive focus-visible:aria-invalid:ring-destructive/20 motion-reduce:active:scale-100 dark:aria-invalid:border-destructive dark:focus-visible:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      touchTarget: {
        coarse: "pointer-coarse:min-h-11",
        "coarse-square": "pointer-coarse:min-h-11 pointer-coarse:min-w-11",
        medium: "max-md:min-h-11",
        small: "max-sm:min-h-11 max-sm:min-w-11",
      },
      focusOnly: {
        true: "not-focus-visible:sr-only",
      },
      hitSlop: {
        coarse:
          "relative after:absolute after:inset-x-0 after:inset-y-0 [@media(pointer:coarse)]:after:-inset-y-2",
      },
      variant: {
        default: "bg-primary bg-clip-border text-primary-foreground hover:bg-primary/90",
        outline: [mutedVariant, "border-control-border bg-card aria-pressed:border-primary/30"],
        ghost: [mutedVariant, "dark:hover:bg-foreground/15 dark:aria-expanded:bg-foreground/15"],
        destructive:
          "bg-destructive-solid bg-clip-border text-destructive-foreground hover:bg-destructive-solid/90 focus-visible:border-destructive focus-visible:ring-destructive/30 dark:focus-visible:ring-destructive/40",
        "destructive-ghost":
          "text-destructive hover:bg-destructive/10 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 aria-expanded:bg-destructive/10 data-[size^=icon]:text-muted-foreground data-[size^=icon]:hover:text-destructive data-[size^=icon]:focus-visible:text-destructive data-[size^=icon]:aria-expanded:text-destructive dark:hover:bg-destructive/20 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
        accent:
          "bg-accent text-accent-foreground hover:bg-row-selected hover:text-row-selected-foreground",
        rail: "text-rail-foreground/70 hover:bg-rail-foreground/10 hover:text-rail-foreground aria-[current=page]:bg-rail-foreground/10 aria-[current=page]:text-rail-foreground",
        sidebar:
          "font-normal text-muted-foreground hover:bg-row-hover hover:text-foreground active:scale-100 aria-[current=page]:font-medium aria-[current=page]:text-foreground in-data-[slot=page-sidebar]:aria-[current=page]:relative in-data-[slot=page-sidebar]:aria-[current=page]:rounded-none in-data-[slot=page-sidebar]:aria-[current=page]:before:absolute in-data-[slot=page-sidebar]:aria-[current=page]:before:inset-y-2 in-data-[slot=page-sidebar]:aria-[current=page]:before:left-0 in-data-[slot=page-sidebar]:aria-[current=page]:before:w-0.5 in-data-[slot=page-sidebar]:aria-[current=page]:before:rounded-full in-data-[slot=page-sidebar]:aria-[current=page]:before:bg-primary",
        property:
          "justify-start font-normal hover:bg-row-hover focus-visible:bg-row-hover active:scale-100 aria-expanded:bg-row-hover aria-selected:bg-row-highlight aria-selected:hover:bg-row-highlight",
        field:
          "w-full justify-between rounded-lg border-input bg-transparent font-normal hover:bg-row-hover active:scale-100 aria-expanded:border-ring aria-expanded:ring-3 aria-expanded:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50",
        disclosure: "text-muted-foreground hover:text-foreground active:scale-100",
        row: "w-full justify-start text-left font-normal whitespace-normal hover:bg-row-hover active:scale-100 aria-pressed:bg-row-selected aria-pressed:text-row-selected-foreground",
      },
      size: {
        default: [standardSize, "h-8"],
        wrap: [standardSize, "h-auto min-h-8 max-w-full py-1 wrap-anywhere whitespace-normal"],
        xs: [smallIconSize, compactSize, "h-6 px-2 text-xs [&_svg:not([class*='size-'])]:size-3"],
        sm: [smallIconSize, compactSize, smallSize, "h-7"],
        "sm-wrap": [smallIconSize, compactSize, smallSize, "h-auto min-h-7 py-1 whitespace-normal"],
        lg: [standardSize, "h-9"],
        icon: "size-8",
        "icon-xs": [smallIconSize, "size-6 [&_svg:not([class*='size-'])]:size-3"],
        "icon-sm": [smallIconSize, "size-7"],
        "icon-touch": "size-11",
        selection: "h-auto min-h-12 gap-x-2 px-3 py-2",
        row: "h-auto gap-2 px-2.5 py-2",
      },
    },
    compoundVariants: [
      { variant: "rail", size: "selection", className: "px-1" },
      { variant: "sidebar", size: "default", className: "gap-2 px-2" },
      { variant: "property", size: "default", className: "h-auto py-1.5" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);
