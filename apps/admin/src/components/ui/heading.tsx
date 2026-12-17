import { cva, type VariantProps } from "class-variance-authority";

const headingVariants = cva("", {
  variants: {
    variant: {
      page: "text-xl font-medium",
      title: "text-sm font-medium",
      inherit: "",
    },
  },
  defaultVariants: { variant: "title" },
});

/**
 * A document heading. `level` sets the outline (`h1`-`h6`); `variant` sets the type role, so an
 * `h3` can read as a card title and an `h2` as a group label.
 */
function Heading({
  level,
  variant = "title",
  ...props
}: Omit<React.ComponentProps<"h2">, "className" | "style"> &
  VariantProps<typeof headingVariants> & { level: 1 | 2 | 3 | 4 | 5 | 6 }) {
  const Tag = `h${level}` as const;
  return (
    <Tag
      data-slot="heading"
      data-variant={variant}
      {...props}
      className={headingVariants({ variant })}
      style={undefined}
    />
  );
}

export { Heading };
