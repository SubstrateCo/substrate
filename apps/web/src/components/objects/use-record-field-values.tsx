import { ApiError } from "@substrate/contracts/http-result";
import type {
  PatchRelationsInput,
  ReadRelationsInput,
  RelationValues,
} from "@substrate/contracts/objects/relations";

import { hashKey, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { RelationFieldValue } from "./relation-field-value";
import { isAccessFailure } from "@/api/access-failure";
import { patchRelationValues } from "@/api/relation-values";
import { ErrorState } from "@/components/feedback/states/error-state";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { queryKeys } from "@/queries/keys";
import { relationValuesOptions } from "@/queries/objects/relation-values";
import { invalidateTargets } from "@/queries/targets";

function affectedRecords(
  input: PatchRelationsInput,
  before: RelationValues["values"] | undefined,
  after: RelationValues["values"],
) {
  const ids = new Set([input.entityId]);
  for (const fieldId of input.clear ?? Object.keys(input.set ?? {})) {
    for (const items of [before?.[fieldId], after[fieldId]]) {
      if (!Array.isArray(items)) continue;
      for (const item of items) if (item.entityType !== "actor") ids.add(item.entityId);
    }
  }
  return ids;
}

export function useRecordFieldValues({
  objectKey,
  entityId,
  canEdit,
  editable,
  enabled = true,
}: ReadRelationsInput & {
  canEdit: boolean;
  editable?: (id: string) => boolean;
  enabled?: boolean;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const client = useQueryClient();
  const options = relationValuesOptions({ organizationId, userId, objectKey, entityId });
  const query = useQuery({ ...options, enabled });
  const change = useMutation({
    mutationKey: options.queryKey,
    mutationFn: (input: PatchRelationsInput) =>
      patchRelationValues({ data: { organizationId, ...input } }),
    onSuccess: (saved, input) => {
      const ids = affectedRecords(input, query.data?.values, saved.values);
      return invalidateTargets(client, [
        { queryKey: queryKeys.related(organizationId), recordIds: ids },
        // Scalar task values and relations share the extension version.
        ...(input.objectKey === "task"
          ? [{ queryKey: queryKeys.task(organizationId, input.entityId) }]
          : []),
      ]);
    },
    onError: () => client.invalidateQueries({ queryKey: options.queryKey }),
  });
  const fields: Record<string, ReactNode> = {};
  if (!enabled || isAccessFailure(query.error)) return { fields };
  if (query.error)
    return {
      fields,
      notice: (
        <ErrorState
          variant="inline"
          title="Couldn't load custom fields"
          onRetry={() => void query.refetch()}
        />
      ),
    };
  const { data } = query;
  if (!data || query.fetchStatus !== "idle") return { fields };
  const save = (fieldId: string, ids: string[], reviewed: string[]) => {
    if (!canEdit || change.isPending) return;
    change.mutate({
      objectKey,
      entityId,
      expectedSchemaVersion: data.schemaVersion,
      expectedVersion: data.version,
      expectedValues: { [fieldId]: reviewed },
      ...(ids.length ? { set: { [fieldId]: ids } } : { clear: [fieldId] }),
    });
  };
  for (const field of data.fields) {
    const writable = field.type !== "lookup" && canEdit && (!editable || editable(field.id));
    fields[field.id] = (
      <RelationFieldValue
        key={hashKey([...options.queryKey, data.schemaVersion, data.version, field.id])}
        field={field}
        value={data.values[field.id]}
        disabled={change.isPending}
        onChange={writable ? save : undefined}
      />
    );
  }
  return {
    fields,
    notice: change.error && (
      <p role="alert">
        {change.error instanceof ApiError && change.error.status === 409
          ? "The fields changed. Review the latest values and try again."
          : "Couldn't update this field. Review the latest values and try again."}
      </p>
    ),
  };
}
