import { ApiError } from "@substrate/contracts/http-result";
import type { FieldManagement } from "@substrate/contracts/objects/availability";
import type { RelationField } from "@substrate/contracts/objects/relations";
import type { TaskField } from "@substrate/contracts/tasks/configuration";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { useState } from "react";

import { fieldObjects } from "./field-labels";
import { FieldTypeSettings } from "./field-type-settings";
import { isAccessFailure } from "@/api/access-failure";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import { NativeField } from "@/components/forms/native-form";
import { SettingsRow } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useCreateWorkspaceField } from "@/queries/objects/management";
import { Plus } from "lucide-react";

type Draft = Extract<TaskField, { type: "relation" | "people" | "lookup" }>;

function workspaceField(field: Draft): RelationField {
  const { id } = field;
  const name = field.name.trim();
  switch (field.type) {
    case "relation":
      return { id, name, type: "record", targetObjectKey: field.target, multiple: field.multiple };
    case "people":
      return { id, name, type: "actor", multiple: field.multiple };
    case "lookup":
      return { ...field, name };
  }
}

export function NewWorkspaceField({
  identity,
  catalog,
  refreshing,
}: {
  identity: WorkspaceIdentity;
  catalog: FieldManagement;
  refreshing: boolean;
}) {
  const { objectKey, schemaVersion } = catalog;
  const apps = useOrganizationApps();
  const create = useCreateWorkspaceField({ ...identity, objectKey });
  const focus = useFocusReturn();
  const [draft, setDraft] = useState<{ field: Draft; schemaVersion: number }>();
  const field = draft?.field;
  const close = () => setDraft(undefined);
  const setField = (field: Draft) => setDraft((draft) => draft && { ...draft, field });
  if (!apps.entityEnabled(objectKey) || isAccessFailure(create.error)) return null;
  const sources = (catalog.lookupTargets ?? []).flatMap(({ referenceFieldId, fields }) => {
    const relation = catalog.fields.find(
      (item) => item.id === referenceFieldId && item.kind === "extension" && !item.retired,
    );
    return relation && fields.length ? [{ value: relation.id, label: relation.label, fields }] : [];
  });
  const stale =
    draft?.schemaVersion !== schemaVersion ||
    (create.error instanceof ApiError && create.error.status === 409);
  const unavailable =
    (field?.type === "relation" && !apps.entityEnabled(field.target)) ||
    (field?.type === "lookup" &&
      !sources.some(
        (source) =>
          source.value === field.referenceFieldId &&
          source.fields.some((item) => item.id === field.targetFieldId),
      ));
  const disabled = stale || refreshing || unavailable || !field?.name.trim();
  return (
    <>
      <SettingsRow
        label="Custom fields"
        control={
          <Button
            size="sm"
            disabled={refreshing || create.isPending}
            onClick={() => {
              create.reset();
              focus.remember();
              setDraft({
                schemaVersion,
                field: {
                  id: crypto.randomUUID(),
                  name: "",
                  type: "relation",
                  target: objectKey,
                  multiple: false,
                },
              });
            }}
          >
            <Plus />
            New field
          </Button>
        }
      />
      {field && (
        <FormDialog
          title="New field"
          description={`This field applies to all ${fieldObjects[objectKey].toLowerCase()} in this workspace. Its type cannot change after saving.`}
          saveLabel="Create field"
          disabled={disabled}
          pending={create.isPending}
          error={
            stale ? "Fields changed. Close this dialog and review the updated list." : create.error
          }
          errorDescription="Couldn’t create the field. Review its settings and try again."
          onRestoreFocus={focus.restore}
          onClose={close}
          nativeValidation
          onSubmit={() => {
            if (disabled) return;
            create.mutate(
              {
                field: workspaceField(field),
                expectedSchemaVersion: schemaVersion,
              },
              { onSuccess: close },
            );
          }}
        >
          <NativeField
            id="workspace-field-name"
            name="name"
            label="Field name"
            autoFocus
            required
            missingMessage="Enter a field name."
            maxLength={100}
            value={field.name}
            onChange={(event) => setField({ ...field, name: event.target.value })}
          />
          <FieldTypeSettings
            scope="workspace"
            field={field}
            sources={sources}
            disabled={stale || refreshing}
            onChange={(next) => {
              if (next.type === "relation" || next.type === "people" || next.type === "lookup")
                setField(next);
            }}
          />
        </FormDialog>
      )}
    </>
  );
}
