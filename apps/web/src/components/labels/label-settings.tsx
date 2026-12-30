import { useState } from "react";

import { LabelBadge } from "./label-badge";
import { LabelForm } from "./label-form";
import { LabelResults } from "./label-results";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { SettingsPanel, SettingsSection } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Item, ItemContent } from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { useLabelMutation, useLabels } from "@/queries/labels";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  Tags,
  Trash2,
} from "lucide-react";

type Label = NonNullable<ReturnType<typeof useLabels>["data"]>[number];

export function LabelSettings({
  organizationId,
  canDelete,
}: {
  organizationId: string;
  canDelete: boolean;
}) {
  const query = useLabels(organizationId);
  const save = useLabelMutation(organizationId);
  const [editing, setEditing] = useState<Label | "new" | null>(null);
  const [removing, setRemoving] = useState<Label | null>(null);
  const [archiving, setArchiving] = useState<Label | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const close = () => {
    setEditing(null);
    setRemoving(null);
    setArchiving(null);
    save.reset();
  };
  const dialog = { pending: save.isPending, error: save.error, onClose: close };
  const labels = query.data ?? [];
  const archived = labels.filter((label) => label.archived);
  const rows = (items: Label[]) => (
    <ul>
      {items.map((label) => {
        const expanded = selected === label.id;
        const Chevron = expanded ? ChevronDown : ChevronRight;
        const ArchiveIcon = label.archived ? ArchiveRestore : Archive;
        return (
          <li key={label.id}>
            <Item>
              <ItemContent>
                <div>
                  {label.archived ? (
                    <LabelBadge label={label} />
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-expanded={expanded}
                      aria-label={`Records with ${label.name}`}
                      onClick={() => setSelected(expanded ? null : label.id)}
                    >
                      <Chevron aria-hidden="true" />
                      <LabelBadge label={label} />
                    </Button>
                  )}
                </div>
              </ItemContent>
              <RowActions label={`Actions for ${label.name}`} alwaysVisible>
                {!label.archived && (
                  <RowAction
                    label={`Edit ${label.name}`}
                    disabled={save.isPending}
                    onClick={() => {
                      save.reset();
                      setEditing(label);
                    }}
                  >
                    <Pencil aria-hidden="true" />
                  </RowAction>
                )}
                <RowAction
                  label={`${label.archived ? "Restore" : "Archive"} ${label.name}`}
                  disabled={save.isPending}
                  onClick={() => {
                    save.reset();
                    if (!label.archived) return setArchiving(label);
                    save.mutate({ action: "update", id: label.id, archived: false });
                  }}
                >
                  <ArchiveIcon aria-hidden="true" />
                </RowAction>
                {canDelete && (
                  <RowAction
                    label={`Delete ${label.name}`}
                    destructive
                    disabled={save.isPending}
                    onClick={() => {
                      save.reset();
                      setRemoving(label);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                  </RowAction>
                )}
              </RowActions>
            </Item>
            {expanded && !label.archived && (
              <LabelResults organizationId={organizationId} labelId={label.id} />
            )}
          </li>
        );
      })}
    </ul>
  );
  return (
    <SettingsPanel
      title="Labels"
      actions={
        <Button
          size="sm"
          disabled={!query.data || save.isPending}
          onClick={() => {
            save.reset();
            setEditing("new");
          }}
        >
          <Plus aria-hidden="true" />
          New label
        </Button>
      }
    >
      {query.isPending && <Spinner aria-label="Loading labels" />}
      {!query.data && query.isError && (
        <ErrorState title="Could not load labels" onRetry={() => void query.refetch()} />
      )}
      {query.data && (
        <>
          {!editing && !removing && <FormMessage error={save.error} />}
          <SettingsSection
            title="Workspace labels"
            description="Select a label to see the records you can access. Changes apply across the workspace."
          >
            {labels.length === archived.length ? (
              <ContentNotice
                title="No active labels"
                icon={Tags}
                variant="compact"
                description="Create a label to organize tasks and files."
              />
            ) : (
              rows(labels.filter((label) => !label.archived))
            )}
          </SettingsSection>
          {!!archived.length && (
            <SettingsSection
              title="Archived"
              description="Restore a label to show it again on the tasks and files that used it."
            >
              {rows(archived)}
            </SettingsSection>
          )}
        </>
      )}
      {editing && (
        <LabelForm
          label={editing === "new" ? undefined : editing}
          labels={labels}
          {...dialog}
          onSave={(fields) => {
            if (editing === "new")
              return save.mutate({ action: "create", ...fields }, { onSuccess: close });
            const changes = {
              ...(fields.name !== editing.name && { name: fields.name }),
              ...(fields.color !== editing.color && { color: fields.color }),
            };
            if (!Object.keys(changes).length) return close();
            save.mutate({ action: "update", id: editing.id, ...changes }, { onSuccess: close });
          }}
        />
      )}
      {archiving && (
        <ConfirmDialog
          title={`Archive “${archiving.name}”?`}
          description="This hides the label from tasks, files and search across the workspace. You can restore it later."
          confirmLabel="Archive label"
          {...dialog}
          onConfirm={() =>
            save.mutate(
              { action: "update", id: archiving.id, archived: true },
              { onSuccess: close },
            )
          }
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Delete “${removing.name}”?`}
          description="This permanently removes the label from every record in the workspace. The records will stay. This action cannot be undone."
          confirmLabel="Delete label"
          destructive
          {...dialog}
          onConfirm={() => save.mutate({ action: "delete", id: removing.id }, { onSuccess: close })}
        />
      )}
    </SettingsPanel>
  );
}
