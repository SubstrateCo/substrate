import { formatValue } from "./format";
import type { CatalogProps } from "./types";
import { ContentNotice } from "@/components/feedback/content-notice";
import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { DomainLink } from "@/components/links/domain-link";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Heading } from "@/components/ui/heading";
import { Progress } from "@/components/ui/progress";
import { cn } from "cn";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";

type Tone = "neutral" | "info" | "success" | "warning" | "danger";

const headingVariants = { 1: "page", 2: "section", 3: "title" } as const;
const textTones = {
  default: "text-foreground",
  muted: "text-muted-foreground",
  success: "text-success",
  warning: "text-warning-text",
  danger: "text-destructive",
} as const;
const tagTones: Record<Tone, TagTone> = {
  neutral: "default",
  info: "working",
  success: "success",
  warning: "warning",
  danger: "destructive",
};
const alertTones = {
  neutral: { icon: Info, variant: "default", role: "status" },
  info: { icon: Info, variant: "default", role: "status" },
  success: { icon: CircleCheck, variant: "success", role: "status" },
  warning: { icon: TriangleAlert, variant: "default", role: "alert" },
  danger: { icon: CircleAlert, variant: "destructive", role: "alert" },
} as const;

export function HeadingView({ element }: CatalogProps<"Heading">) {
  const level = element.props.level ?? 2;
  return (
    <Heading level={level} variant={headingVariants[level]} className="wrap-break-word">
      {element.props.text}
    </Heading>
  );
}

export function TextView({ element }: CatalogProps<"Text">) {
  const { text, tone = "default", size = "md" } = element.props;
  return (
    <p
      className={cn(
        "max-w-prose wrap-break-word whitespace-pre-line",
        size === "sm" ? "text-xs" : "text-sm",
        textTones[tone],
      )}
    >
      {text}
    </p>
  );
}

export function BadgeView({ element }: CatalogProps<"Badge">) {
  return <Tag tone={tagTones[element.props.tone ?? "neutral"]}>{element.props.text}</Tag>;
}

export function AlertView({ element }: CatalogProps<"Alert">) {
  const { title, description, tone = "info" } = element.props;
  const { icon: Icon, variant, role } = alertTones[tone];
  return (
    <Alert presentation="inline" variant={variant} role={role}>
      <Icon aria-hidden="true" className={tone === "warning" ? "text-warning" : undefined} />
      <div className="font-medium">{title}</div>
      {description && <AlertDescription>{description}</AlertDescription>}
    </Alert>
  );
}

export function EmptyStateView({ element }: CatalogProps<"EmptyState">) {
  return (
    <ContentNotice
      variant="compact"
      title={element.props.title}
      description={element.props.description}
    />
  );
}

export function MetricView({ element }: CatalogProps<"Metric">) {
  const { label, value, format = "number", currency, decimals, hint } = element.props;
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card p-4">
      <span className="truncate text-xs font-medium text-muted-foreground">{label}</span>
      <span className="truncate text-2xl font-medium tabular-nums">
        {formatValue(value, format, { currency, decimals })}
      </span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

export function ProgressView({ element }: CatalogProps<"Progress">) {
  const { label, value } = element.props;
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {label && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="truncate">{label}</span>
          <span className="text-muted-foreground tabular-nums">{percent}%</span>
        </div>
      )}
      <Progress value={percent} aria-label={label ?? "Progress"} />
    </div>
  );
}

export function LinkView({ element }: CatalogProps<"Link">) {
  return <DomainLink href={element.props.href}>{element.props.label}</DomainLink>;
}
