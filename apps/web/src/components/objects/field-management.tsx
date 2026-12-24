import { ApiError } from "@substrate/contracts/http-result";
import type {
  FieldAvailabilityInput,
  FieldManagement as Catalog,
} from "@substrate/contracts/objects/availability";
import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";

import { fieldObjects } from "./field-labels";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { SettingsRow } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";

export function FieldManagement({
  fields,
  scope,
  scopeName,
  schemaVersion,
  pending,
  refreshing,
  error,
  onChange,
  onReset,
}: {
  fields: Catalog["fields"];
  scope: FieldAvailabilityInput;
  scopeName: string;
  schemaVersion: number;
  pending: boolean;
  refreshing?: boolean;
  error: Error | null;
  onChange: (input: ChangeObjectFieldAvailability, onSuccess: () => void) => void;
  onReset: () => void;
}) {
  const dialog = useStateDialog<ChangeObjectFieldAvailability>();
  const request = dialog.value;
  const selected = fields.find((field) => field.id === request?.fieldId);
  const stale =
    request &&
    (request.expectedSchemaVersion !== schemaVersion ||
      (request.action === "restore") !== selected?.retired ||
      request.objectKey !== scope.objectKey ||
      request.projectEntityId !== scope.projectEntityId);
  const conflict = error instanceof ApiError && error.status === 409;
  const remove = request?.action === "retire";
  const target = scope.projectEntityId ? `project “${scopeName}”` : `workspace “${scopeName}”`;
  const impact = `all ${fieldObjects[scope.objectKey].toLowerCase()} in ${target}`;
  const kind = selected?.kind === "native" ? "built-in" : "custom";
  if (refreshing) return <LoadingState variant="inline" label="Refreshing fields" />;
  return (
    <>
      {fields.map(({ id, label: name, kind, retired }) => {
        const label = retired ? "Restore" : "Remove";
        const owner = scope.projectEntityId ? "Project" : "Workspace";
        return (
          <SettingsRow
            key={id}
            label={name}
            description={[owner, kind === "native" ? "Built-in" : "Custom", retired && "Removed"]
              .filter(Boolean)
              .join(" · ")}
            control={
              <Button
                variant="outline"
                size="sm"
                aria-label={`${label} ${name}`}
                disabled={pending}
                onClick={() => {
                  onReset();
                  dialog.open({
                    ...scope,
                    fieldId: id,
                    action: retired ? "restore" : "retire",
                    expectedSchemaVersion: schemaVersion,
                  });
                }}
              >
                {label}
              </Button>
            }
          />
        );
      })}
      {request && (
        <ConfirmDialog
          title={`${remove ? "Remove" : "Restore"} “${selected?.label ?? "field"}”?`}
          description={
            remove
              ? `This hides the ${kind} field on ${impact}. Existing values are kept. You can restore the field here.`
              : `This restores the ${kind} field on ${impact}. People with access may see saved values again.`
          }
          confirmLabel={remove ? "Remove field" : "Restore field"}
          destructive={remove}
          confirmDisabled={!!stale || conflict}
          pending={pending}
          error={
            stale ? "The fields changed. Close this dialog and review the latest list." : error
          }
          errorDescription={
            conflict
              ? "A workflow or active subscription may still use this field. Review the refreshed list before trying again."
              : "Couldn’t change the field. Review its settings and try again."
          }
          onRestoreFocus={dialog.restoreFocus}
          onClose={dialog.close}
          onConfirm={() => {
            if (!pending && !stale && !conflict) onChange(request, dialog.close);
          }}
        />
      )}
    </>
  );
}
