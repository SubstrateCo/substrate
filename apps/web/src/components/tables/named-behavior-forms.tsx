import type { RowValues, TableColumn } from "@substrate/contracts/tables/input";

import { useState } from "react";

import { CellEditor } from "./grid/cell-editor";
import {
  actionValues,
  fromNamedRuleFilters,
  namedRuleFields,
  toNamedRuleFilters,
  type NamedAction,
  type NamedRule,
} from "./named-behavior";
import type { TableDetail } from "./types";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FilterBar } from "@/components/filters";
import { LabeledField } from "@/components/forms/labeled-field";
import { OptionSelect } from "@/components/forms/option-select";
import { SelectField } from "@/components/forms/select-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type FormProps<T> = {
  detail: TableDetail;
  initial?: T;
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onSave: (saved: T) => Promise<void>;
};

export function RuleForm({ detail, initial, onSave, ...props }: FormProps<NamedRule>) {
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const [name, setName] = useState(initial?.name ?? "");
  const [filters, setFilters] = useState(() =>
    fromNamedRuleFilters(detail.table.columns, initial?.filters ?? []),
  );
  const [validation, setValidation] = useState<string>();
  return (
    <FormDialog
      title={initial ? "Edit rule" : "New rule"}
      saveLabel={initial ? "Save" : "Create rule"}
      {...props}
      error={validation ?? props.error}
      disabled={!name.trim()}
      onSubmit={async () => {
        setValidation(undefined);
        let savedFilters;
        try {
          savedFilters = toNamedRuleFilters(
            detail.table.columns,
            filters.value,
            filters.additional,
          );
        } catch (error) {
          setValidation(error instanceof Error ? error.message : "Check the rule conditions.");
          return;
        }
        await onSave({
          id,
          name: name.trim(),
          filters: savedFilters,
        })
          .then(props.onClose)
          .catch(() => {});
      }}
    >
      <div className="grid gap-4">
        <BehaviorName kind="Rule" name={name} onChange={setName} />
        <FilterBar
          fields={namedRuleFields(detail.table.columns).filter(
            (field) => !filters.additional.some((filter) => filter.fieldId === field.id),
          )}
          value={filters.value}
          onValueChange={(value) => setFilters({ ...filters, value })}
        />
        {filters.additional.length > 0 && (
          <div className="grid gap-2">
            <p className="text-sm text-muted-foreground">
              {filters.additional.length} advanced conditions are kept unchanged.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setFilters({ ...filters, additional: [] })}
            >
              Clear advanced conditions
            </Button>
          </div>
        )}
      </div>
    </FormDialog>
  );
}

export function ActionForm({ detail, initial, onSave, ...props }: FormProps<NamedAction>) {
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const [name, setName] = useState(initial?.name ?? "");
  const [ruleId, setRuleId] = useState(initial?.ruleId ?? "");
  const [set, setValues] = useState<RowValues>(initial?.set ?? {});
  const [validation, setValidation] = useState<string>();
  const columns = detail.table.columns.filter(
    (column): column is Exclude<TableColumn, { type: "lookup" | "actor" | "record" }> => {
      const writable =
        column.type !== "lookup" && column.type !== "actor" && column.type !== "record";
      return !column.retired && writable;
    },
  );
  return (
    <FormDialog
      title={initial ? "Edit action" : "New action"}
      saveLabel={initial ? "Save" : "Create action"}
      {...props}
      error={validation ?? props.error}
      disabled={!name.trim()}
      onSubmit={async () => {
        setValidation(undefined);
        let values: RowValues;
        try {
          values = actionValues(detail.table.columns, set);
        } catch (error) {
          setValidation(error instanceof Error ? error.message : "Check the action values.");
          return;
        }
        const saved: NamedAction = {
          id,
          name: name.trim(),
          set: values,
        };
        if (ruleId) saved.ruleId = ruleId;
        await onSave(saved)
          .then(props.onClose)
          .catch(() => {});
      }}
    >
      <div className="grid gap-4">
        <BehaviorName kind="Action" name={name} onChange={setName} />
        <SelectField
          label="Required rule"
          value={ruleId}
          onChange={setRuleId}
          options={[
            { value: "", label: "Any row" },
            ...detail.table.rules.map((rule) => ({ value: rule.id, label: rule.name })),
          ]}
        />
        <LabeledField
          id="action-add-column"
          label="Columns to change"
          renderControl={({ id: fieldId }) => (
            <OptionSelect
              trigger={{ id: fieldId }}
              value=""
              onChange={(columnId) => {
                const column = columns.find((item) => item.id === columnId);
                if (!column) return;
                let value: RowValues[string] = "";
                if (column.type === "checkbox") value = false;
                else if (column.type === "multi_select") value = [];
                setValues({ ...set, [columnId]: value });
              }}
              options={[
                { value: "", label: "Choose a column" },
                ...columns.flatMap((column) =>
                  Object.hasOwn(set, column.id) ? [] : [{ value: column.id, label: column.name }],
                ),
              ]}
            />
          )}
        />
        {columns.flatMap((column) => {
          if (!Object.hasOwn(set, column.id)) return [];
          const value = set[column.id];
          return (
            <div key={column.id} className="grid gap-2">
              {column.type === "checkbox" ? (
                <Label>
                  <Checkbox
                    checked={set[column.id] === true}
                    onCheckedChange={(checked) =>
                      setValues({ ...set, [column.id]: checked === true })
                    }
                  />
                  {column.name}
                </Label>
              ) : (
                <CellEditor
                  column={column}
                  value={value}
                  references={[]}
                  actors={detail.actors}
                  onChange={(value) => setValues({ ...set, [column.id]: value })}
                />
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  const next = { ...set };
                  delete next[column.id];
                  setValues(next);
                }}
              >
                Do not change {column.name}
              </Button>
            </div>
          );
        })}
      </div>
    </FormDialog>
  );
}

function BehaviorName({
  kind,
  name,
  onChange,
}: {
  kind: string;
  name: string;
  onChange: (name: string) => void;
}) {
  return (
    <LabeledField
      id="behavior-name"
      label={`${kind} name`}
      renderControl={({ id }) => (
        <Input
          id={id}
          value={name}
          onChange={(event) => onChange(event.target.value)}
          maxLength={100}
          autoFocus
        />
      )}
    />
  );
}
