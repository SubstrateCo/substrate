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
  const table = useQuery(tableQueryOptions(scope.organizationId, source?.targetTableId));
  const keys = (source?.targetTableId ? [] : (source?.types ?? [])).flatMap((type) => {
    const parsed = fieldAvailabilityObject.safeParse(type);
    return parsed.success ? [parsed.data] : [];
  });
  const native = useQueries({
    queries: keys.map((objectKey) => fieldAvailabilityOptions({ ...scope, objectKey })),
  });
  const supported = Boolean(
    source && (source.targetTableId || (keys.length && keys.length === source.types.length)),
  );
  const queries = source?.targetTableId ? [table] : native;
  const failed = queries.some((query) => query.error);
  const loading = supported && queries.some((query) => !query.data || query.fetchStatus !== "idle");
  let options: { value: string; label: string }[] = [];
  if (supported && !failed && !loading) {
    if (source?.targetTableId) {
      options = (table.data?.table.columns ?? [])
        .filter((field) => !field.retired && isScalarField(field))
        .map((field) => ({ value: field.id, label: field.name }));
    } else {
      const catalogs = native.map((query) => query.data?.lookupFields ?? []);
      options = (catalogs[0] ?? [])
        .filter((field) =>
          catalogs.every((catalog) => catalog.some((item) => item.id === field.id)),
        )
        .map((field) => ({ value: field.id, label: field.label }));
    }
  }
  const valid = options.some((option) => option.value === targetFieldId);
  useEffect(() => onValidityChange(valid), [onValidityChange, valid]);
  const unavailable = queries.some((query) => isAccessFailure(query.error));
  let description = source?.multiple
    ? "Shows a read-only list of formatted values from linked records."
    : "Shows a read-only formatted value from the linked record.";
  if (!source) description = "Choose a relation field first.";
  else if (!supported) description = "Field choices are unavailable for this record type.";
  else if (failed)
    description = unavailable ? "Linked fields are unavailable." : "Couldn’t load linked fields.";
  else if (loading) description = "Loading linked fields…";
  else if (!options.length) description = "No readable scalar fields are available.";
  else if (targetFieldId && !valid)
    description = "The saved field is unavailable. Choose another field.";
  return (
    <>
      <SelectField
        label="Field to show"
        value={valid ? targetFieldId : ""}
        options={options}
        onChange={onChange}
        errors={errors}
        disabled={loading || !options.length}
      />
      <Field>
        <FieldDescription>{description}</FieldDescription>
      </Field>
    </>
  );
}
