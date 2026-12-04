import type { JsonValue } from "@substrate/contracts/harness-runtime";
import type {
  InterfaceComponentName,
  InterfaceComponentProps,
} from "@substrate/contracts/interfaces/catalog";

import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useId, useMemo } from "react";

import { formatValue } from "./format";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { Tag, type TagTone } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { DomainLink } from "@/components/links/domain-link";
import { AppTable, createAppColumnHelper } from "@/components/table";
import { TablePane } from "@/components/tables/table-pane";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Heading } from "@/components/ui/heading";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink, tableLink } from "@/lib/navigation/record-links";
import { tableQueryOptions } from "@/queries/tables/options";
import { useBoundProp, type ComponentRenderProps } from "@json-render/react";
import { cn } from "cn";
import { CircleAlert, CircleCheck, Info, Rows3, TriangleAlert } from "lucide-react";
import { z } from "zod";

/** What the renderer passes a catalog component: its resolved props, children and events. */
export type CatalogProps<K extends InterfaceComponentName> = ComponentRenderProps<
  InterfaceComponentProps<K>
>;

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

type Column = InterfaceComponentProps<"DataTable">["columns"][number];
type DataRow = { id: string; values: Record<string, JsonValue> };

const helper = createAppColumnHelper<DataRow>();
const numeric = new Set(["number", "currency", "percent"]);
const rowId = z.object({ id: z.string() });

function dataColumns(columns: Column[]) {
  return helper.columns(
    columns.map((column) =>
      helper.accessor((row) => row.values[column.key], {
        id: column.key,
        header: column.label,
        enableSorting: false,
        meta: { align: numeric.has(column.format ?? "text") ? "end" : "start" },
        cell: ({ getValue }) =>
          formatValue(getValue(), column.format, { currency: column.currency }),
      }),
    ),
  );
}

export function DataTableView({ element }: CatalogProps<"DataTable">) {
  const { columns, rows, emptyText } = element.props;
  const definitions = useMemo(() => dataColumns(columns), [columns]);
  const data = useMemo(
    () =>
      rows.map((values, index) => {
        const named = rowId.safeParse(values);
        return { id: named.success ? named.data.id : String(index), values };
      }),
    [rows],
  );
  return (
    <AppTable
      name="interface rows"
      columns={definitions}
      data={data}
      getRowId={(row) => row.id}
      empty={{
        icon: Rows3,
        title: emptyText ?? "Nothing to show",
        description: "",
        variant: "compact",
      }}
    />
  );
}

export function RecordLinkView({ element }: CatalogProps<"RecordLink">) {
  const { organizationId } = useWorkspaceScope();
  return (
    <Link
      {...recordLink(organizationId, element.props)}
      className="truncate text-sm text-primary underline-offset-4 hover:underline"
    >
      {element.props.label}
    </Link>
  );
}

/** The real table, with the viewer's own access, filters and edits. */
export function TableViewView({ element }: CatalogProps<"TableView">) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const detail = useQuery(tableQueryOptions(organizationId, element.props.tableId));
  if (detail.isPending) return <LoadingState label="Loading table" />;
  if (detail.error)
    return (
      <ErrorState
        title="Could not open table"
        description={actionErrorMessage(detail.error, "You may not have access to this table.")}
        onRetry={() => void detail.refetch()}
      />
    );
  return (
    <div className="flex min-h-96 min-w-0 flex-col">
      <TablePane
        key={detail.data.table.entityId}
        organizationId={organizationId}
        detail={detail.data}
        onOpenRow={(row) => {
          void navigate(tableLink(organizationId, row.tableEntityId, row.entityId));
        }}
      />
    </div>
  );
}

const buttonVariants = {
  primary: "default",
  secondary: "outline",
  ghost: "ghost",
  danger: "destructive",
} as const;

export function ButtonView({ element, emit, loading }: CatalogProps<"Button">) {
  const { label, variant = "primary", disabled } = element.props;
  return (
    <Button
      size="sm"
      variant={buttonVariants[variant]}
      disabled={disabled || loading}
      onClick={() => emit("press")}
    >
      {label}
    </Button>
  );
}

export function TextInputView({ element, bindings, emit }: CatalogProps<"TextInput">) {
  const id = useId();
  const { label, placeholder, multiline } = element.props;
  const [value, setValue] = useBoundProp(element.props.value, bindings?.value);
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        <Textarea
          id={id}
          placeholder={placeholder}
          value={value ?? ""}
          onChange={(event) => setValue(event.target.value)}
        />
      ) : (
        <Input
          id={id}
          placeholder={placeholder}
          value={value ?? ""}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) emit("submit");
          }}
        />
      )}
    </div>
  );
}

export function SelectView({ element, bindings, emit }: CatalogProps<"Select">) {
  const id = useId();
  const { label, options } = element.props;
  const [value, setValue] = useBoundProp(element.props.value, bindings?.value);
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        value={value ?? ""}
        onChange={(event) => {
          setValue(event.target.value);
          emit("change");
        }}
      >
        {value === undefined && <NativeSelectOption value="">Choose…</NativeSelectOption>}
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}

export function CheckboxView({ element, bindings, emit }: CatalogProps<"Checkbox">) {
  const id = useId();
  const [checked, setChecked] = useBoundProp(element.props.checked, bindings?.checked);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Checkbox
        id={id}
        checked={checked ?? false}
        onCheckedChange={(next) => {
          setChecked(next === true);
          emit("change");
        }}
      />
      <Label htmlFor={id}>{element.props.label}</Label>
    </div>
  );
}
