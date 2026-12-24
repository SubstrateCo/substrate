import type { FieldAvailabilityInput } from "@substrate/contracts/objects/availability";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { useQuery } from "@tanstack/react-query";

import { FieldManagement } from "./field-management";
import { NewWorkspaceField } from "./new-workspace-field";
import { isAccessFailure } from "@/api/access-failure";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { fieldManagementOptions, useChangeFieldAvailability } from "@/queries/objects/management";

export function FieldCatalog({
  identity,
  scope,
  scopeName,
}: {
  identity: WorkspaceIdentity;
  scope: FieldAvailabilityInput;
  scopeName: string;
}) {
  const target = { ...identity, ...scope };
  const query = useQuery(fieldManagementOptions(target));
  const change = useChangeFieldAvailability(target);
  if (isAccessFailure(query.error) || isAccessFailure(change.error))
    return <p role="alert">Field management is unavailable for this scope.</p>;
  if (query.error)
    return (
      <ErrorState
        variant="inline"
        title="Couldn’t load fields"
        onRetry={() => void query.refetch()}
      />
    );
  if (!query.data) return <LoadingState variant="inline" label="Loading fields" />;
  const { fields, schemaVersion } = query.data;
  return (
    <>
      {!scope.projectEntityId && (
        <NewWorkspaceField
          identity={identity}
          catalog={query.data}
          refreshing={query.fetchStatus !== "idle" || change.isPending}
        />
      )}
      {!fields.length ? (
        <p className="text-sm text-muted-foreground">No fields can be removed or restored here.</p>
      ) : (
        <FieldManagement
          scope={scope}
          scopeName={scopeName}
          schemaVersion={schemaVersion}
          refreshing={query.fetchStatus !== "idle"}
          fields={fields}
          pending={change.isPending}
          error={change.error}
          onReset={change.reset}
          onChange={(input, onSuccess) => change.mutate(input, { onSuccess })}
        />
      )}
    </>
  );
}
