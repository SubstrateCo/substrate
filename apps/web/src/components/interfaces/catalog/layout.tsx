import type { CatalogProps } from "./types";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { cn } from "cn";

const gaps = { sm: "gap-2", md: "gap-4", lg: "gap-6" } as const;
const aligns = {
  start: "items-start",
  center: "items-center",
  end: "items-end",
  stretch: "items-stretch",
} as const;
const justifies = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  between: "justify-between",
} as const;
// Columns follow the interface's own width, so a narrow pane gets one column.
const columns = [
  "grid-cols-1",
  "grid-cols-1 @lg:grid-cols-2",
  "grid-cols-1 @lg:grid-cols-2 @3xl:grid-cols-3",
  "grid-cols-1 @lg:grid-cols-2 @3xl:grid-cols-4",
] as const;

export function StackView({ element, children }: CatalogProps<"Stack">) {
  const { direction = "vertical", gap = "md", align, justify, wrap } = element.props;
  return (
    <div
      className={cn(
        "flex min-w-0",
        direction === "horizontal" ? "flex-row" : "flex-col",
        gaps[gap],
        align ? aligns[align] : direction === "horizontal" && "items-center",
        justify && justifies[justify],
        (wrap ?? direction === "horizontal") && "flex-wrap",
      )}
    >
      {children}
    </div>
  );
}

export function GridView({ element, children }: CatalogProps<"Grid">) {
  const { columns: count = 2, gap = "md" } = element.props;
  const span = columns[Math.min(4, Math.max(1, Math.round(count))) - 1];
  return <div className={cn("grid min-w-0", span, gaps[gap])}>{children}</div>;
}

export function CardView({ element, children }: CatalogProps<"Card">) {
  const { title, description } = element.props;
  return (
    <Card size="sm" className="min-w-0">
      {(title || description) && (
        <CardHeader>
          {title && <CardTitle>{title}</CardTitle>}
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
      )}
      {children && <CardContent className="flex flex-col gap-4">{children}</CardContent>}
    </Card>
  );
}

export function SeparatorView() {
  return <Separator />;
}
