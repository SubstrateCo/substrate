import { useState } from "react";

import { LabelBadge } from "./label-badge";
import { LabelForm } from "./label-form";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SettingsPanel, SettingsSection } from "@/components/layout/settings";
import { useAfterClose } from "@/components/messaging/use-after-close";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { useLabelMutation, useLabels } from "@/queries/labels";
import { Archive, ArchiveRestore, ChevronDown, Pencil, Plus, Tags, Trash2 } from "lucide-react";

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
  const { later, onCloseAutoFocus } = useAfterClose();
  const close = () => {
    setEditing(null);
    setRemoving(null);
    setArchiving(null);
    save.reset();
  };
  const dialog = { pending: save.isPending, error: save.error, onClose: close };
  const labels = query.data ?? [];
  const archived = labels.filter((label) => label.archived);
  const chips = (items: Label[]) => (
    <ul className="flex flex-wrap gap-2">
      {items.map((label) => (
        <li key={label.id}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                disabled={save.isPending}
                aria-label={`Actions for ${label.name}`}
              >
                <LabelBadge label={label} />
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" onCloseAutoFocus={onCloseAutoFocus}>
              {label.archived ? (
                <DropdownMenuItem
                  onSelect={() => save.mutate({ action: "update", id: label.id, archived: false })}
                >
                  <ArchiveRestore aria-hidden="true" /> Restore label
                </DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => later(() => setEditing(label))}>
                    <Pencil aria-hidden="true" /> Edit label
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => later(() => setArchiving(label))}>
                    <Archive aria-hidden="true" /> Archive label
                  </DropdownMenuItem>
                </>
              )}
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => later(() => setRemoving(label))}
                  >
                    <Trash2 aria-hidden="true" /> Delete label
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </li>
      ))}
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
          {!editing && !removing && !archiving && <FormMessage error={save.error} />}
          <SettingsSection title="Workspace labels" description="Shared across tasks and files.">
            {labels.length === archived.length ? (
              <ContentNotice
                title="No active labels"
                icon={Tags}
                variant="compact"
                description="Create a label to organize tasks and files."
              />
            ) : (
              chips(labels.filter((label) => !label.archived))
            )}
          </SettingsSection>
          {!!archived.length && (
            <SettingsSection
              title="Archived"
              description="Restore a label to show it again on the tasks and files that used it."
            >
              {chips(archived)}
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
