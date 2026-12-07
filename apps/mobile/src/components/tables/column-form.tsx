import { requiredAppsForEntityType } from "@substrate/contracts/apps";
import { recordTypes } from "@substrate/contracts/records";
import {
  columnFormSchema,
  columnFormValues,
  toColumnInput,
  type ColumnFormValues,
} from "@substrate/contracts/tables/forms";
import {
  columnDefinition,
  columnTypes,
  referenceableTypes,
  type ReferenceableType,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { useState } from "react";
import { View } from "react-native";

import { CheckMark } from "./check-box";
import { haptic } from "@/components/ui/haptics";
import { Label } from "@/components/ui/label";
import { Text } from "@/components/ui/text";
import { newRequestId } from "@/features/records/format";
import { SelectField, SwitchField, TextField } from "@/features/records/ui/fields";
import { Row } from "@/features/records/ui/rows";
import { FormSheet } from "@/features/records/ui/sheet";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import type { QueryScope } from "@/queries/keys";

export const columnTypeLabels: Record<TableColumn["type"], string> = {
  text: "Text",
  number: "Number",
  actor: "People",
  checkbox: "Checkbox",
  date: "Date",
  datetime: "Date and time",
  select: "Select",
  multi_select: "Multi-select",
  url: "URL",
  record: "Records",
};

const numberFormats = [
  { value: "number", label: "Number" },
  { value: "currency", label: "Currency" },
  { value: "percent", label: "Percentage" },
] as const;

/** Each form field's first validation issue, as the web form shows them after a save attempt. */
function fieldErrors(values: ColumnFormValues) {
  const parsed = columnFormSchema.safeParse(values);
  const errors: Partial<Record<keyof ColumnFormValues, string>> = {};
  if (parsed.success) return errors;
  for (const issue of parsed.error.issues) {
    const field = String(issue.path[0] ?? "") as keyof ColumnFormValues;
    errors[field] ??= issue.message;
  }
  return errors;
}

/** Adds or edits a column, as the web column dialog. A saved column keeps its type. */
export function ColumnForm({
  scope,
  column,
  pending,
  error,
  onSave,
  onClose,
}: {
  scope: QueryScope;
  column?: TableColumn;
  pending: boolean;
  /** The save error; the form shows its own validation errors on each field. */
  error: Error | null;
  onSave: (column: TableColumn) => void;
  onClose: () => void;
}) {
  const apps = useWorkspaceApps(scope);
  const savedTypes: readonly ReferenceableType[] = column?.type === "record" ? column.types : [];
  // A type whose app is off stays listed while the column already allows it.
  const typeChoices = referenceableTypes.filter(
    (type) =>
      (!!apps.enabledApps && requiredAppsForEntityType(type).every(apps.enabled)) ||
      savedTypes.includes(type),
  );
  const [initial] = useState(() => columnFormValues(column, newRequestId()));
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const errors = submitted ? fieldErrors(values) : {};
  const set = (change: Partial<ColumnFormValues>) => setValues({ ...values, ...change });
  const savedOptions =
    column?.type === "select" || column?.type === "multi_select" ? column.options : [];
  const save = () => {
    setSubmitted(true);
    const parsed = columnDefinition.safeParse(
      toColumnInput(values, savedOptions, () => newRequestId()),
    );
    if (parsed.success && !Object.keys(fieldErrors(values)).length) onSave(parsed.data);
  };
  return (
    <FormSheet
      title={column ? "Edit column" : "Add column"}
      description="All columns are optional. Rows do not require a name or title."
      saveLabel="Save column"
      dirty={JSON.stringify(values) !== JSON.stringify(initial)}
      pending={pending}
      error={error}
      snapPoints={["88%"]}
      onSave={save}
      onClose={onClose}
    >
      <TextField
        label="Column name"
        value={values.name}
        onChange={(name) => set({ name })}
        maxLength={100}
        error={errors.name}
        autoFocus={!column}
      />
      <SelectField
        label="Type"
        value={values.type}
        disabled={!!column}
        choices={columnTypes.map((type) => ({ value: type, label: columnTypeLabels[type] }))}
        onChange={(type) => set({ type })}
        description={errors.type}
      />
      {values.type === "number" ? (
        <>
          <SelectField
            label="Number format"
            value={values.format}
            choices={[...numberFormats]}
            onChange={(format) => set({ format })}
          />
          {values.format === "currency" ? (
            <TextField
              label="Currency code"
              value={values.currency}
              onChange={(currency) => set({ currency: currency.toUpperCase() })}
              maxLength={3}
              autoCapitalize="characters"
              autoCorrect={false}
              error={errors.currency}
            />
          ) : null}
          <TextField
            label="Displayed decimal places"
            value={String(values.decimals)}
            onChange={(decimals) => set({ decimals: Number(decimals) })}
            keyboardType="number-pad"
            maxLength={2}
            error={errors.decimals}
          />
          <Text className="text-sm text-muted-foreground">
            Formatting does not round stored values. Percentages store fractions: 0.25 displays as
            25%.
          </Text>
        </>
      ) : null}
      {values.type === "actor" ? (
        <SwitchField
          label="Allow multiple people"
          checked={values.multiple}
          onChange={(multiple) => {
            // A column that allows several people cannot go back to one.
            if (column?.type === "actor" && column.multiple) return;
            set({ multiple });
          }}
        />
      ) : null}
      {values.type === "record" ? (
        <>
          <View className="gap-2" accessibilityLabel="Record types">
            <Label>Record types</Label>
            <View className="-mx-4 border-t border-border">
              {typeChoices.map((option) => {
                const checked = values.types.includes(option);
                return (
                  <Row
                    key={option}
                    title={recordTypes[option].plural}
                    leading={<CheckMark checked={checked} />}
                    accessibilityLabel={`${recordTypes[option].plural}${checked ? ", chosen" : ""}`}
                    onPress={() => {
                      haptic("selection");
                      set({
                        types: checked
                          ? values.types.filter((item) => item !== option)
                          : [...values.types, option],
                      });
                    }}
                  />
                );
              })}
            </View>
            {errors.types ? <Text className="text-sm text-destructive">{errors.types}</Text> : null}
          </View>
          <SwitchField
            label="Allow multiple records"
            checked={values.multiple}
            onChange={(multiple) => {
              if (column?.type === "record" && column.multiple) return;
              set({ multiple });
            }}
          />
          <Text className="text-sm text-muted-foreground">
            A cell shows only the records each reader can open. Referencing a record does not share
            it.
          </Text>
        </>
      ) : null}
      {values.type === "text" ? (
        <SwitchField
          label="Multiline text"
          checked={values.multiline}
          onChange={(multiline) => set({ multiline })}
        />
      ) : null}
      {values.type === "select" || values.type === "multi_select" ? (
        <TextField
          label="Options, one per line"
          value={values.optionsText}
          onChange={(optionsText) => set({ optionsText })}
          multiline
          error={errors.optionsText}
          description="Keep existing options. Rename them in place or add new lines."
        />
      ) : null}
    </FormSheet>
  );
}
