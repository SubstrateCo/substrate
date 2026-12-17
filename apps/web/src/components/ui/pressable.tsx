/* oxlint-disable deslop/no-shape-in-symbol-names -- focusShape is the approved focus-ring geometry policy, not a data-shape abstraction. */
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";

const pressableVariants = cva(
  "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        plain: "",
        segment: "hover:bg-row-hover aria-expanded:bg-row-hover",
      },
      focusShape: {
        default: "",
        control: "rounded-md",
        card: "rounded-lg",
      },
      focus: {
        default: "",
        inset: "focus-visible:ring-inset",
        stretched:
          "after:absolute after:inset-0 after:rounded-lg focus-visible:ring-0 focus-visible:after:ring-2 focus-visible:after:ring-ring/50",
      },
    },
    defaultVariants: { variant: "plain", focusShape: "default", focus: "default" },
  },
);

/**
 * A click target with no button chrome: a row or card target, a name that opens a card, or a
 * text-like action. It owns the focus ring and disabled state; native layout and content own the rest. Use
 * Button for anything that should look like a button.
 */
function Pressable({
  variant,
  focusShape,
  focus,
  type = "button",
  asChild = false,
  ...props
}: Omit<React.ComponentProps<"button">, "className" | "style"> &
  VariantProps<typeof pressableVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="pressable"
      type={asChild ? undefined : type}
      {...props}
      className={cn(
        pressableVariants({ variant, focusShape, focus }),
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- Preserve Radix's button-root context-menu touch-callout suppression without accepting injected style.
        "data-[slot=context-menu-trigger]:select-none data-[slot=context-menu-trigger]:[-webkit-touch-callout:none]",
      )}
      style={undefined}
    />
  );
}

export { Pressable };
