import { useForm } from "@tanstack/react-form";

import type { FilterEditorProps, NumberFilterField } from "../types";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { z } from "zod";

const operators = ["equal to", "less than", "greater than", "between"] as const;

function numberFilterSchema(numeric: NumberFilterField["numeric"]) {
  const number = z
    .string()
    .refine(
      (value) =>
        value !== "" &&
        (numeric === "decimal"
          ? Number.isFinite(Number(value))
          : Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 1_000_000),
    );
  return z
    .object({ operator: z.enum(operators), start: number, end: z.string() })
    .refine(
      ({ operator, start, end }) =>
        operator !== "between" || (number.safeParse(end).success && Number(end) >= Number(start)),
    );
}

export function NumberEditor({
  field,
  clause,
  onChange,
  onDone,
}: FilterEditorProps<NumberFilterField>) {
  const decimal = field.numeric === "decimal";
  const schema = numberFilterSchema(field.numeric);
  const form = useForm({
    defaultValues: {
      operator: operators.find((candidate) => candidate === clause?.operator) ?? "equal to",
      start: clause?.values[0] ?? "1",
      end: clause?.values[1] ?? clause?.values[0] ?? "1",
    },
    onSubmit: ({ value }) => {
      if (!schema.safeParse(value).success) return;
      const { operator, start, end } = value;
      onChange({ operator, values: operator === "between" ? [start, end] : [start] });
      onDone();
    },
  });
  return (
    <form
      className="grid gap-3 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Subscribe selector={(state) => state.values}>
        {(values) => {
          const between = values.operator === "between";
          let valueLabel = between ? "Minimum count" : "Count";
          if (decimal) valueLabel = "Value";
          const input = (name: "start" | "end", label: string, min?: number) => {
            const id = `${field.id}-${name === "start" ? "count" : "until"}`;
            return (
              <div className="grid min-w-0 flex-1 gap-2">
                <Label htmlFor={id}>{label}</Label>
                <form.Field name={name}>
                  {(bound) => (
                    <Input
                      id={id}
                      type="number"
                      autoFocus={name === "start"}
                      min={min}
                      max={decimal ? undefined : 1_000_000}
                      step={decimal ? "any" : 1}
                      value={bound.state.value}
                      onChange={(event) => bound.handleChange(event.target.value)}
                    />
                  )}
                </form.Field>
              </div>
            );
          };
          return (
            <>
              <div className="grid gap-2">
                <Label htmlFor={`${field.id}-operator`}>Condition</Label>
                <form.Field name="operator">
                  {(operator) => (
                    <OptionSelect
                      value={operator.state.value}
                      onChange={(value) => {
                        const next = operators.find((candidate) => candidate === value);
                        if (next) operator.handleChange(next);
                      }}
                      options={(field.operators ?? operators).map((value) => ({
                        value,
                        label: value.charAt(0).toUpperCase() + value.slice(1),
                      }))}
                      trigger={{
                        id: `${field.id}-operator`,
                        className: "w-full",
                        "aria-label": `${field.label} comparison`,
                      }}
                    />
                  )}
                </form.Field>
              </div>
              <div className="flex items-start gap-2">
                {input("start", valueLabel, decimal ? undefined : 0)}
                {between && input("end", "Maximum count", Number(values.start))}
              </div>
              {between && <p className="text-xs text-muted-foreground">Includes both values.</p>}
              <div className="flex items-center justify-end gap-2 border-t pt-3">
                <Button type="button" variant="ghost" size="sm" onClick={onDone}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={!schema.safeParse(values).success}>
                  Apply filter
                </Button>
              </div>
            </>
          );
        }}
      </form.Subscribe>
    </form>
  );
}
