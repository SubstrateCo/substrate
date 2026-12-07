import type { Insets } from "react-native";

import { cva, type VariantProps } from "class-variance-authority";

/**
 * The web `buttonVariants` (`apps/web/src/components/ui/button-variants.ts`) in native classes:
 * the same variant and size names, heights, paddings, radii, and colour tokens. Hover becomes the
 * pressed look. Text classes live in `buttonTextVariants`, since native text does not inherit
 * from its container. `button-variants.test.ts` keeps both in step with the web.
 */
const buttonVariants = cva(
  "group shrink-0 flex-row items-center justify-center rounded-md border border-transparent",
  {
    variants: {
      variant: {
        default: "bg-primary active:bg-primary/90",
        outline: "border-control-border bg-card active:bg-muted",
        ghost: "active:bg-muted dark:active:bg-foreground/15",
        avatar: "rounded-full bg-accent active:bg-accent/80",
        destructive: "bg-destructive-solid active:bg-destructive-solid/90",
        "destructive-ghost": "active:bg-destructive/10 dark:active:bg-destructive/20",
        link: "",
        accent: "bg-accent active:bg-row-selected",
        rail: "active:bg-rail-foreground/10",
        workspace: "border-rail-foreground/20 bg-rail-foreground/10 active:bg-rail-foreground/20",
        sidebar: "active:bg-row-hover",
        property: "justify-start active:bg-row-hover",
        field:
          "w-full justify-between rounded-lg border-input bg-transparent active:bg-row-hover dark:bg-input/30 dark:active:bg-input/50",
        disclosure: "",
        reaction: "border-border bg-card active:bg-muted",
      },
      size: {
        default: "h-8 gap-1.5 px-2.5",
        xs: "h-6 gap-1 rounded-md px-2",
        sm: "h-7 gap-1 rounded-md px-2.5",
        "sm-wrap": "h-auto min-h-7 gap-1 rounded-md px-2.5 py-1",
        lg: "h-9 gap-1.5 px-2.5",
        icon: "size-8",
        "icon-xs": "size-6 rounded-md",
        "icon-sm": "size-7 rounded-md",
        "icon-lg": "size-9",
        selection: "h-auto min-h-12 gap-x-2 px-3 py-2",
        chip: "h-auto min-h-6 gap-1 rounded-md px-2 py-1",
      },
    },
    compoundVariants: [
      { variant: "sidebar", size: "default", className: "gap-2 px-2" },
      { variant: "property", size: "default", className: "h-auto py-1.5" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

const buttonTextVariants = cva("text-sm font-medium text-foreground", {
  variants: {
    variant: {
      default: "text-primary-foreground",
      outline: "",
      ghost: "",
      avatar: "text-xs font-semibold text-accent-foreground",
      destructive: "text-destructive-foreground",
      "destructive-ghost": "text-destructive",
      link: "text-primary group-active:underline",
      accent: "text-accent-foreground",
      rail: "text-rail-foreground/70",
      workspace: "text-rail-foreground",
      sidebar: "font-normal text-muted-foreground",
      property: "font-normal",
      field: "font-normal",
      disclosure: "text-muted-foreground",
      reaction: "text-muted-foreground",
    },
    size: {
      default: "",
      xs: "text-xs",
      sm: "text-sm",
      "sm-wrap": "text-sm",
      lg: "",
      icon: "",
      "icon-xs": "",
      "icon-sm": "",
      "icon-lg": "",
      selection: "",
      chip: "text-xs",
    },
  },
  defaultVariants: {
    variant: "default",
    size: "default",
  },
});

type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;
type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

/**
 * The web `aria-current` / `aria-pressed` looks of `rail`, `sidebar` and `reaction`, which native
 * shows for `accessibilityState.selected`. Native has no menus anchored to their trigger, so only
 * `field` keeps the web open (`aria-expanded`) look.
 */
const selectedVariants: Partial<Record<ButtonVariant, string>> = {
  rail: "border-accent-foreground/15 bg-accent active:bg-accent",
  sidebar: "bg-row-selected active:bg-row-selected",
  reaction: "border-primary/30 bg-accent active:bg-accent",
};
const selectedTextVariants: Partial<Record<ButtonVariant, string>> = {
  rail: "text-accent-foreground",
  sidebar: "font-medium text-row-selected-foreground",
  reaction: "text-accent-foreground",
};
const expandedVariants: Partial<Record<ButtonVariant, string>> = {
  field: "border-ring",
};

/** Web `[&_svg]` sizes: 16px, 12px at `xs`/`icon-xs`/`chip`, 14px at `sm`. */
const iconSizes: Record<ButtonSize, string> = {
  default: "size-4",
  xs: "size-3",
  sm: "size-3.5",
  "sm-wrap": "size-3.5",
  lg: "size-4",
  icon: "size-4",
  "icon-xs": "size-3",
  "icon-sm": "size-4",
  "icon-lg": "size-4",
  selection: "size-4",
  chip: "size-3",
};

/** The visual height in dp of each size, as on the web. Sizes that grow use their minimum. */
const buttonHeights: Record<ButtonSize, number> = {
  default: 32,
  xs: 24,
  sm: 28,
  "sm-wrap": 28,
  lg: 36,
  icon: 32,
  "icon-xs": 24,
  "icon-sm": 28,
  "icon-lg": 36,
  selection: 48,
  chip: 24,
};

/** The smallest touch target the platforms recommend, in dp. */
const MIN_TOUCH = 44;

/**
 * Extends the touch area of a control smaller than 44dp without changing its layout. Square icon
 * sizes grow on every side; text buttons only grow vertically, since their width is already larger.
 */
function touchSlop(size: ButtonSize): Insets | undefined {
  const extra = Math.max(0, (MIN_TOUCH - buttonHeights[size]) / 2);
  if (!extra) return undefined;
  return size.startsWith("icon")
    ? { top: extra, bottom: extra, left: extra, right: extra }
    : { top: extra, bottom: extra };
}

/** Web variants that set `active:scale-100`: they stay still under the finger. */
const stillVariants: ReadonlySet<ButtonVariant> = new Set([
  "sidebar",
  "property",
  "field",
  "disclosure",
]);

export {
  buttonHeights,
  buttonTextVariants,
  buttonVariants,
  expandedVariants,
  iconSizes,
  selectedTextVariants,
  selectedVariants,
  stillVariants,
  touchSlop,
};
export type { ButtonSize, ButtonVariant };
