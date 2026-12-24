import { fieldAvailabilityObject } from "@substrate/contracts/objects/fields";
import type { LookupTargets } from "@substrate/contracts/objects/relations";
import type { TaskField } from "@substrate/contracts/tasks/configuration";

import { fieldKind, fieldLabels } from "./field-types";
import { OptionSelect } from "@/components/forms/option-select";
import { fieldObjects } from "@/components/objects/field-labels";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";

export function FieldTypeSettings({
  field,
  sources,
  scope,
  disabled,
  required = false,
  onChange,
}: {
  field: TaskField;
  sources: {
    value: string;
    label: string;
    multiple?: boolean;
    fields: LookupTargets[number]["fields"];
  }[];
  scope: "project" | "workspace";
  disabled: boolean;
  required?: boolean;
  onChange: (next: TaskField) => void;
}) {
  const apps = useOrganizationApps();
  const targets = fieldAvailabilityObject.options
    .filter(apps.entityEnabled)
    .map((key) => ({ value: key, label: fieldObjects[key] }));
  const { id, name } = field;
  const source =
    field.type === "lookup"
      ? sources.find((item) => item.value === field.referenceFieldId)
      : undefined;
  const selectSource = (next: (typeof sources)[number]) => {
    onChange({
      id,
      name,
      type: "lookup",
      referenceFieldId: next.value,
      targetFieldId: next.fields[0]!.id,
    });
  };
  const change = (kind: keyof typeof fieldLabels) => {
    if (kind === fieldKind(field)) return;
    if (kind === "text" || kind === "number" || kind === "boolean")
      return onChange({ id, name, type: kind });
    if (required) return;
    if (kind === "people") return onChange({ id, name, type: kind, multiple: false });
    if (kind === "lookup") {
      if (sources[0]) selectSource(sources[0]);
      return;
    }
    const target = field.type === "relation" ? field.target : targets.at(0)?.value;
    if (target) onChange({ id, name, type: "relation", target, multiple: kind === "multiple" });
  };
  const typeId = `type-${id}`;
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-4">
      <Field>
        <FieldLabel htmlFor={typeId}>Field type</FieldLabel>
        <OptionSelect
          trigger={{ id: typeId }}
          value={fieldKind(field)}
          options={[
            ...(scope === "project"
              ? [
                  { value: "text" as const, label: fieldLabels.text },
                  { value: "number" as const, label: fieldLabels.number },
                  { value: "boolean" as const, label: fieldLabels.boolean },
                ]
              : []),
            {
              value: "relation",
              label: fieldLabels.relation,
              disabled: required || !targets.length,
            },
            {
              value: "multiple",
              label: fieldLabels.multiple,
              disabled: required || !targets.length,
            },
            { value: "people", label: fieldLabels.people, disabled: required },
            { value: "lookup", label: fieldLabels.lookup, disabled: required || !sources.length },
          ]}
          onChange={change}
        />
        {!disabled && required && (
          <FieldDescription>
            Clear requirements to use a relation, People or Lookup.
          </FieldDescription>
        )}
        {!disabled && !required && !sources.length && (
          <FieldDescription>Lookup needs a saved relation with a readable field.</FieldDescription>
        )}
      </Field>
      {field.type === "people" && (
        <Field>
          <FieldLabel htmlFor={`allow-${id}`}>Allow</FieldLabel>
          <OptionSelect
            trigger={{ id: `allow-${id}` }}
            value={field.multiple ? "many" : "one"}
            options={[
              { value: "one", label: "One person" },
              { value: "many", label: "Multiple people" },
            ]}
            onChange={(choice) => onChange({ ...field, multiple: choice === "many" })}
          />
          <FieldDescription>Only active workspace members can be selected.</FieldDescription>
        </Field>
      )}
      {field.type === "relation" && (
        <Field>
          <FieldLabel htmlFor={`target-${id}`}>Related record type</FieldLabel>
          <OptionSelect
            trigger={{ id: `target-${id}` }}
            value={field.target}
            options={targets}
            placeholder="Unavailable record type"
            onChange={(target) => onChange({ ...field, target })}
          />
        </Field>
      )}
      {field.type === "lookup" && (
        <>
          <Field>
            <FieldLabel htmlFor={`source-${id}`}>Relation field</FieldLabel>
            <OptionSelect
              trigger={{ id: `source-${id}` }}
              value={field.referenceFieldId}
              options={sources}
              placeholder="Unavailable relation"
              onChange={(key) => {
                const next = sources.find((item) => item.value === key);
                if (next && next !== source) selectSource(next);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`lookup-${id}`}>Field to show</FieldLabel>
            <OptionSelect
              trigger={{ id: `lookup-${id}` }}
              value={field.targetFieldId}
              options={source?.fields.map((item) => ({ value: item.id, label: item.label })) ?? []}
              placeholder="Unavailable field"
              onChange={(targetFieldId) => onChange({ ...field, targetFieldId })}
            />
            <FieldDescription>
              {source?.multiple
                ? "Shows a read-only list of values from linked records."
                : "Shows read-only values from linked records."}
            </FieldDescription>
          </Field>
        </>
      )}
    </fieldset>
  );
}
