import { ModelLabel } from "./usage-model-label";
import { formatCost, formatCount, freshInput, tokenLabel, type ModelUsage } from "./usage-summary";
import { AppTable, createAppColumnHelper } from "@/components/data-table";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Heading } from "@/components/ui/heading";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BarChart3, Info } from "lucide-react";

const helper = createAppColumnHelper<ModelUsage>();
const columns = helper.columns([
  helper.accessor("model", {
    header: "Model",
    enableSorting: false,
    cell: (context) => (
      <div className="flex min-w-0 items-center gap-2">
        <ModelLabel model={context.row.original} />
        <Popover>
          <PopoverTrigger asChild>
            <IconAction size="icon-xs" label={`Token details for ${context.row.original.model}`}>
              <Info aria-hidden="true" />
            </IconAction>
          </PopoverTrigger>
          <PopoverContent width="wide" align="start">
            <Heading level={3} variant="title">
              {context.row.original.model}
            </Heading>
            <TokenDetails model={context.row.original} />
          </PopoverContent>
        </Popover>
      </div>
    ),
  }),
  helper.accessor("turns", {
    header: "Turns",
    enableSorting: false,
    meta: { align: "end", width: "w-20" },
    cell: (context) => formatCount(context.getValue()),
  }),
  helper.accessor("tokens", {
    header: "Tokens",
    enableSorting: false,
    meta: { align: "end", width: "w-24" },
    cell: (context) => tokenLabel(context.row.original, "tokens"),
  }),
  helper.display({
    id: "freshInput",
    header: "Fresh input",
    meta: { align: "end", width: "w-24" },
    cell: (context) => {
      const value = freshInput(context.row.original);
      return value === null ? "—" : formatCount(value);
    },
  }),
  helper.accessor("cacheRead", {
    header: "Cache read",
    enableSorting: false,
    meta: { align: "end", width: "w-28" },
    cell: (context) => tokenLabel(context.row.original, "cacheRead"),
  }),
  helper.accessor("output", {
    header: "Output",
    enableSorting: false,
    meta: { align: "end", width: "w-24" },
    cell: (context) => tokenLabel(context.row.original, "output"),
  }),
  helper.accessor("costUsd", {
    header: "Est. cost",
    enableSorting: false,
    meta: { align: "end", width: "w-24" },
    cell: (context) => (context.row.original.pricedTurns ? formatCost(context.getValue()) : "—"),
  }),
]);

function TokenDetails({ model }: { model: ModelUsage }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs tabular-nums">
      {(
        [
          ["Input (incl. cache)", tokenLabel(model, "input")],
          ["Output (incl. reasoning)", tokenLabel(model, "output")],
          ["Cache read", tokenLabel(model, "cacheRead")],
          ["Cache write", tokenLabel(model, "cacheWrite")],
          ["Reasoning", tokenLabel(model, "reasoning")],
        ] as const
      ).map(([label, value]) => (
        <div key={label} className="space-y-1">
          <dt className="text-muted-foreground">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function UsageBreakdown({ models }: { models: ModelUsage[] }) {
  return (
    <section aria-label="Model breakdown" className="min-w-0 space-y-4">
      <Heading level={2} variant="label">
        Model breakdown
      </Heading>
      <AppTable
        name="Model usage"
        columns={columns}
        data={models}
        getRowId={(model) => model.id}
        pagination={{ mode: "client", pageSize: 100 }}
        empty={{ title: "No models recorded", icon: BarChart3 }}
        renderMobileRow={(model) => (
          <div className="min-w-0 space-y-4 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2 text-sm font-medium">
              <ModelLabel model={model} />
              <span className="tabular-nums">
                {model.pricedTurns ? formatCost(model.costUsd) : "—"}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {formatCount(model.turns)} turns · {tokenLabel(model, "tokens")} tokens
            </p>
            <TokenDetails model={model} />
          </div>
        )}
      />
    </section>
  );
}
