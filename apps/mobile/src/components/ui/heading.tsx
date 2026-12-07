import { Platform, Text } from "react-native";

import { cn } from "@/lib/utils";
import { cva, type VariantProps } from "class-variance-authority";

/**
 * The web `Heading` type roles (`apps/web/src/components/ui/heading.tsx`): `page` 20px, `record`
 * 18px snug, `section` 16px, `title` 14px, all medium; `label` 12px medium muted.
 */
const headingVariants = cva("font-medium text-foreground", {
  variants: {
    variant: {
      page: "text-xl",
      record: cn("text-lg", Platform.select({ web: "leading-snug", native: "leading-[24.75px]" })),
      section: "text-base",
      title: "text-sm",
      label: "text-xs text-muted-foreground",
    },
  },
  defaultVariants: { variant: "title" },
});

function Heading({
  variant,
  className,
  ...props
}: React.ComponentProps<typeof Text> & VariantProps<typeof headingVariants>) {
  return (
    <Text
      role="heading"
      accessibilityRole="header"
      className={cn(headingVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Heading, headingVariants };
