import { Fragment, useState } from "react";

import { FieldEditor } from "./editors/field-editor";
import { FilterControlShell } from "./filter-control-shell";
import { fieldOperators, operatorLabel, summarizeClause } from "./filter-value";
import type { FilterClause, FilterField } from "./types";
import { IconAction } from "@/components/feedback/actions/icon-action";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Pressable } from "@/components/ui/pressable";
import { Separator } from "@/components/ui/separator";
import { X } from "lucide-react";

const segmentClassName = "flex h-full min-w-0 items-center gap-1 rounded-sm px-2";

export function FilterPill({
  field,
  clause,
  onChange,
}: {
  field: FilterField;
  clause: FilterClause;
  onChange: (clause: FilterClause | undefined) => void;
}) {
  const [editing, setEditing] = useState(false);
  const Icon = field.icon;
  const operators = fieldOperators(field);
  const count = clause.values.length;
  const operator = operatorLabel(clause.operator, count);
  const summary = summarizeClause(field, clause);
  // A fixed "is" adds nothing to the pill or its accessible label.
  const withOperator = operators.length > 1 || clause.operator !== "is";
  const label = withOperator
    ? `${field.label} ${operator} ${summary.text}`
    : `${field.label}: ${summary.text}`;
  return (
    <FilterControlShell role="group" aria-label={label} className="min-w-0">
      <span className="flex shrink-0 items-center gap-1 px-2 font-medium">
        <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        {field.label}
      </span>
      <Separator orientation="vertical" />
      {operators.length > 1 ? (
        <DropdownMenu>
          <span className="grid shrink-0">
            <DropdownMenuTrigger asChild>
              <Pressable
                focus="inset"
                variant="segment"
                aria-label={`${field.label} operator: ${operator}`}
              >
                <span className={`${segmentClassName} text-muted-foreground`}>{operator}</span>
              </Pressable>
            </DropdownMenuTrigger>
          </span>
          <DropdownMenuContent collisionPadding={8}>
            <DropdownMenuRadioGroup
              value={clause.operator}
              onValueChange={(next) => {
                const chosen = operators.find((candidate) => candidate === next);
                if (!chosen) return;
                let values = clause.values;
                if (field.kind === "number") {
                  values = clause.values.slice(0, 1);
                  if (chosen === "between")
                    values = [clause.values[0]!, clause.values[1] ?? clause.values[0]!];
                }
                onChange({ operator: chosen, values });
              }}
            >
              {operators.map((candidate) => (
                <DropdownMenuRadioItem key={candidate} value={candidate}>
                  {operatorLabel(candidate, count)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        withOperator && (
          <span className="flex shrink-0 items-center px-2 text-muted-foreground">{operator}</span>
        )
      )}
      {withOperator && <Separator orientation="vertical" />}
      <Popover open={editing} onOpenChange={setEditing}>
        <span className="grid min-w-0 grid-cols-1">
          <PopoverTrigger asChild>
            <Pressable
              focus="inset"
              variant="segment"
              aria-label={`${field.label}: ${summary.text}`}
              title={count > 1 ? summary.labels.join(", ") : undefined}
            >
              <span className={segmentClassName}>
                {summary.icons.length > 0 && (
                  <span
                    aria-hidden="true"
                    className="flex shrink-0 items-center gap-0.5 [&>svg]:size-3.5 [&>svg]:shrink-0"
                  >
                    {summary.icons.map(({ value, icon }) => (
                      <Fragment key={value}>{icon}</Fragment>
                    ))}
                  </span>
                )}
                <span className="min-w-0 truncate">{summary.text}</span>
              </span>
            </Pressable>
          </PopoverTrigger>
        </span>
        <PopoverContent
          variant="reference"
          align="start"
          collisionPadding={8}
          width={field.kind === "date" ? "content" : "default"}
          scroll={field.kind === "date" ? "auto" : "default"}
        >
          <div className="flex max-h-(--radix-popover-content-available-height) min-h-0 max-w-full min-w-0 flex-col">
            <FieldEditor
              field={field}
              clause={clause}
              onChange={onChange}
              onDone={() => setEditing(false)}
            />
          </div>
        </PopoverContent>
      </Popover>
      {!field.required && (
        <>
          <Separator orientation="vertical" />
          <span className="flex shrink-0 items-center px-0.5">
            <IconAction
              type="button"
              size="icon-xs"
              label={`Remove ${field.label} filter`}
              onClick={() => onChange(undefined)}
            >
              <X aria-hidden="true" />
            </IconAction>
          </span>
        </>
      )}
    </FilterControlShell>
  );
}
