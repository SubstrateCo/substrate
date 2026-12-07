import {
  tableFilterSpec,
  type TableFilterClause,
  type TableFilterOperator,
  type TableFilterSpec,
  type TableFilterValue,
} from "@substrate/contracts/tables/filters";
import type { TableColumn } from "@substrate/contracts/tables/input";

import { useState } from "react";
import { FlatList, ScrollView, View } from "react-native";

import { CheckMark } from "./check-box";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { formatDate } from "@/features/records/format";
import { DateField, TextField } from "@/features/records/ui/fields";
import { Row } from "@/features/records/ui/rows";
import type { TableActor } from "@/features/tables/requests";
import {
  CalendarDays,
  Check,
  ChevronLeft,
  Hash,
  ListFilter,
  Type,
  Users,
  X,
  type LucideIcon,
} from "lucide-react-native";

const icons: Record<Exclude<TableColumn["type"], "record">, LucideIcon> = {
  number: Hash,
  date: CalendarDays,
  datetime: CalendarDays,
  checkbox: Check,
  actor: Users,
  select: ListFilter,
  multi_select: ListFilter,
  text: Type,
  url: Type,
};

export type TableFilterField = {
  id: string;
  label: string;
  icon: LucideIcon;
  spec: TableFilterSpec;
};

/** The filter bar's fields: each column's shared filter, with its icon and the table's people. */
export function tableFilterFields(
  columns: TableColumn[],
  actors: readonly TableActor[],
): TableFilterField[] {
  return columns.flatMap((column): TableFilterField[] => {
    const spec = tableFilterSpec(column);
    if (!spec || column.type === "record") return [];
    const options =
      column.type === "actor" && spec.kind === "option"
        ? {
            ...spec,
            options: actors.map((actor) => ({ value: actor.entityId, label: actor.name })),
          }
        : spec;
    return [{ id: column.id, label: column.name, icon: icons[column.type], spec: options }];
  });
}

function operatorsOf(spec: TableFilterSpec): readonly TableFilterOperator[] {
  return spec.operators ?? ["contains", "is", "is not"];
}

function summary(field: TableFilterField, clause: TableFilterClause) {
  const { spec } = field;
  if (spec.kind === "option") {
    const labels = clause.values.map(
      (value) => spec.options.find((option) => option.value === value)?.label ?? "Unknown",
    );
    return labels.length === 1 ? labels[0]! : `${labels.length} selected`;
  }
  if (spec.kind === "date") return formatDate(clause.values[0]);
  return clause.values[0] ?? "";
}

function clauseLabel(field: TableFilterField, clause: TableFilterClause) {
  return `${field.label} ${clause.operator} ${summary(field, clause)}`;
}

/**
 * A table's filters, as the web filter bar: a Filter button, one pill per filter, and Clear
 * filters. Each pill opens its editor; its X removes it.
 */
export function TableFilterBar({
  fields,
  value,
  onChange,
}: {
  fields: TableFilterField[];
  value: TableFilterValue;
  onChange: (value: TableFilterValue) => void;
}) {
  const [open, setOpen] = useState<{ fieldId: string | null } | null>(null);
  const active = fields.flatMap((field) => {
    const clause = value[field.id];
    return clause?.values.length ? [{ field, clause }] : [];
  });
  const without = (id: string) => {
    const next = { ...value };
    delete next[id];
    return next;
  };
  if (!fields.length) return null;
  return (
    <View className="border-b border-border">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityLabel="Filters"
        contentContainerClassName="items-center gap-2 px-4 py-2"
        keyboardShouldPersistTaps="handled"
      >
        {active.length < fields.length ? (
          <Button variant="outline" size="sm" onPress={() => setOpen({ fieldId: null })}>
            <Icon as={ListFilter} />
            <Text>Filter</Text>
          </Button>
        ) : null}
        {active.map(({ field, clause }) => (
          <View key={field.id} className="flex-row items-center">
            <Button
              variant="outline"
              size="sm"
              accessibilityLabel={clauseLabel(field, clause)}
              onPress={() => setOpen({ fieldId: field.id })}
            >
              <Icon as={field.icon} />
              <Text>{field.label}</Text>
              <Text className="font-normal text-muted-foreground">{clause.operator}</Text>
              <Text className="max-w-32 font-normal" numberOfLines={1}>
                {summary(field, clause)}
              </Text>
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              accessibilityLabel={`Remove ${field.label} filter`}
              onPress={() => onChange(without(field.id))}
            >
              <Icon as={X} />
            </Button>
          </View>
        ))}
        {active.length ? (
          <Button variant="disclosure" size="sm" onPress={() => onChange({})}>
            <Icon as={X} />
            <Text>Clear filters</Text>
          </Button>
        ) : null}
      </ScrollView>
      {open ? (
        <FilterDialog
          fields={fields}
          value={value}
          fieldId={open.fieldId}
          onApply={(id, clause) => onChange(clause ? { ...value, [id]: clause } : without(id))}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </View>
  );
}

function FilterDialog({
  fields,
  value,
  fieldId: initialFieldId,
  onApply,
  onClose,
}: {
  fields: TableFilterField[];
  value: TableFilterValue;
  fieldId: string | null;
  onApply: (fieldId: string, clause: TableFilterClause | undefined) => void;
  onClose: () => void;
}) {
  const [fieldId, setFieldId] = useState(initialFieldId);
  const field = fields.find((candidate) => candidate.id === fieldId);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader className="flex-row items-center gap-1 border-b border-border">
          {field && initialFieldId === null ? (
            <Button
              variant="ghost"
              size="icon-sm"
              onPress={() => setFieldId(null)}
              accessibilityLabel="Back to filters"
            >
              <Icon as={ChevronLeft} />
            </Button>
          ) : null}
          <DialogTitle className="flex-1">{field?.label ?? "Filter"}</DialogTitle>
        </DialogHeader>
        {field ? (
          <ClauseEditor
            key={field.id}
            field={field}
            clause={value[field.id]}
            onApply={(clause) => {
              onApply(field.id, clause);
              onClose();
            }}
          />
        ) : (
          <FlatList
            className="shrink"
            data={fields}
            keyExtractor={(item) => item.id}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => {
              const clause = value[item.id];
              return (
                <Row
                  title={item.label}
                  leading={<Icon as={item.icon} className="text-muted-foreground" />}
                  trailing={
                    clause?.values.length ? (
                      <Text className="text-sm text-muted-foreground" numberOfLines={1}>
                        {summary(item, clause)}
                      </Text>
                    ) : undefined
                  }
                  chevron
                  onPress={() => setFieldId(item.id)}
                />
              );
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ClauseEditor({
  field,
  clause,
  onApply,
}: {
  field: TableFilterField;
  clause: TableFilterClause | undefined;
  onApply: (clause: TableFilterClause | undefined) => void;
}) {
  const { spec } = field;
  const operators = operatorsOf(spec);
  const [operator, setOperator] = useState<TableFilterOperator>(clause?.operator ?? operators[0]!);
  const [values, setValues] = useState<readonly string[]>(clause?.values ?? []);
  const apply = (next = values) =>
    onApply(next.filter((item) => item.trim()).length ? { operator, values: next } : undefined);
  const [text, setText] = useState(values[0] ?? "");
  const numberInvalid = spec.kind === "number" && !!text.trim() && !Number.isFinite(Number(text));
  return (
    <>
      {operators.length > 1 ? (
        <View className="px-4 pt-3">
          <SegmentedControl
            accessibilityLabel={`${field.label} operator`}
            value={operator}
            onValueChange={setOperator}
            options={operators.map((item) => ({ value: item, label: item }))}
          />
        </View>
      ) : null}
      {spec.kind === "option" ? (
        <FlatList
          className="shrink"
          data={spec.options}
          keyExtractor={(item) => item.value}
          accessibilityLabel={field.label}
          ListEmptyComponent={
            <Text className="p-6 text-center text-sm text-muted-foreground">
              Nothing to choose yet.
            </Text>
          }
          renderItem={({ item }) => {
            const checked = values.includes(item.value);
            return (
              <Row
                title={item.label}
                leading={<CheckMark checked={checked} />}
                accessibilityLabel={`${item.label}${checked ? ", chosen" : ""}`}
                onPress={() => {
                  haptic("selection");
                  if (!spec.multiple) return apply([item.value]);
                  setValues(
                    checked
                      ? values.filter((candidate) => candidate !== item.value)
                      : [...values, item.value],
                  );
                }}
              />
            );
          }}
        />
      ) : (
        <View className="px-4 py-4">
          {spec.kind === "date" ? (
            <DateField
              label={field.label}
              value={values[0] ?? ""}
              onChange={(date) => setValues(date ? [date] : [])}
              description=""
            />
          ) : (
            <TextField
              label={field.label}
              value={text}
              onChange={setText}
              keyboardType={spec.kind === "number" ? "numeric" : "default"}
              autoCapitalize="none"
              autoFocus
              onSubmitEditing={() => !numberInvalid && apply([text])}
              error={numberInvalid ? "Enter a number." : null}
            />
          )}
        </View>
      )}
      {spec.kind !== "option" || spec.multiple ? (
        <DialogFooter>
          <Button
            disabled={numberInvalid}
            onPress={() => apply(spec.kind === "text" || spec.kind === "number" ? [text] : values)}
          >
            <Text>Apply</Text>
          </Button>
        </DialogFooter>
      ) : null}
    </>
  );
}
