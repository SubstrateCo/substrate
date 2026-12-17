import { cva, type VariantProps } from "class-variance-authority";

const textLinkVariants = cva(
  "rounded-sm underline-offset-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
  {
    variants: {
      variant: {
        default: "text-primary underline decoration-primary/40 hover:decoration-current",
        quiet: "hover:underline",
      },
      overflow: {
        default: "",
        truncate: "min-w-0 truncate",
        wrap: "min-w-0 wrap-anywhere",
      },
    },
    defaultVariants: { variant: "default", overflow: "default" },
  },
);

/**
 * A link to a page outside the app. It opens in a new tab (the system browser on desktop) and
 * never passes the opener or referrer. In-app links are router `Link`s.
 */
function TextLink({
  variant,
  overflow,
  ...props
}: Omit<React.ComponentProps<"a">, "target" | "rel" | "className" | "style"> &
  VariantProps<typeof textLinkVariants>) {
  return (
    <a
      data-slot="text-link"
      target="_blank"
      rel="noopener noreferrer"
      {...props}
      className={textLinkVariants({ variant, overflow })}
      style={undefined}
    />
  );
}

export { TextLink };
