import { fieldAvailabilityObject, isScalarField } from "@substrate/contracts/objects/fields";
import type { TableColumn } from "@substrate/contracts/tables/input";

import { useQueries, useQuery } from "@tanstack/react-query";

import { useEffect } from "react";

import { isAccessFailure } from "@/api/access-failure";
import { SelectField } from "@/components/forms/select-field";
import { Field, FieldDescription } from "@/components/ui/field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { fieldAvailabilityOptions } from "@/queries/objects/availability";
import { tableQueryOptions } from "@/queries/tables/options";

type Source = Extract<TableColumn, { type: "record" }>;

function commonLookupFields([first = [], ...others]: { id: string; label: string }[][]) {
  return first
    .filter((field) => others.every((catalog) => catalog.some((item) => item.id === field.id)))
    .map((field) => ({ value: field.id, label: field.label }));
}

export function LookupFieldPicker({
  source,
  targetFieldId,
  errors,
  onChange,
  onValidityChange,
}: {
  source?: Source;
  targetFieldId: string;
  errors: ({ message?: string } | undefined)[];
  onChange: (value: string) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const scope = useWorkspaceScope();
  const tableId = source?.targetTableId;
  const table = useQuery(tableQueryOptions(scope.organizationId, tableId));
  const types = tableId ? [] : (source?.types ?? []);
  const keys = types.flatMap((type) => {
    const parsed = fieldAvailabilityObject.safeParse(type);
    return parsed.success ? [parsed.data] : [];
  });
  const native = useQueries({
    queries: keys.map((objectKey) => fieldAvailabilityOptions({ ...scope, objectKey })),
  });
  const queries = tableId ? [table] : native;
  let options: { value: string; label: string }[] = [];
  let description: string;
  if (!source) description = "Choose a relation field first.";
  else if (!tableId && (!keys.length || keys.length !== types.length))
    description = "Field choices are unavailable for this record type.";
  else if (queries.some((query) => query.error))
    description = queries.some((query) => isAccessFailure(query.error))
      ? "Linked fields are unavailable."
      : "Couldn’t load linked fields.";
  else if (queries.some((query) => !query.data || query.fetchStatus !== "idle"))
    description = "Loading linked fields…";
  else {
    options = tableId
      ? (table.data?.table.columns ?? [])
          .filter((field) => !field.retired && isScalarField(field))
          .map((field) => ({ value: field.id, label: field.name }))
      : commonLookupFields(native.map((query) => query.data?.lookupFields ?? []));
    description = source.multiple
      ? "Shows a read-only list of formatted values from linked records."
      : "Shows a read-only formatted value from the linked record.";
    if (!options.length) description = "No readable scalar fields are available.";
  }
  const valid = options.some((option) => option.value === targetFieldId);
  useEffect(() => onValidityChange(valid), [onValidityChange, valid]);
  if (options.length && targetFieldId && !valid)
    description = "The saved field is unavailable. Choose another field.";
  return (
    <>
      <SelectField
        label="Field to show"
        value={valid ? targetFieldId : ""}
        options={options}
        onChange={onChange}
        errors={errors}
        disabled={!options.length}
      />
      <Field>
        <FieldDescription>{description}</FieldDescription>
      </Field>
    </>
  );
}
