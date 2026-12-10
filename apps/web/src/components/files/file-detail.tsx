import { atLeast, permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";
import {
  fileNameFormSchema,
  filePreviewKind,
  type LibraryRecord,
} from "@substrate/contracts/files/library";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useRef, useState } from "react";

import { fileSize, fileType } from "./file-presentation";
import { fileDownloadUrl, fileImageUrl, getFileAccess, shareFileRecord } from "@/api/files/library";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { FormTextField } from "@/components/forms/form-text-field";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { Property, PropertyList, RecordSection } from "@/components/layout/record-section";
import { RecordActivity } from "@/components/records/activity/record-activity";
import {
  RecordDetailLayout,
  RecordDetailLoading,
} from "@/components/records/detail/record-detail-layout";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { RecordPicker } from "@/components/records/record-picker";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Image } from "@/components/ui/image";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { filesLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import {
  filePreviewOptions,
  fileRecordOptions,
  invalidateFileLibrary,
  useFileLibraryMutations,
} from "@/queries/files/library";
import { queryKeys } from "@/queries/keys";
import { Download, File, FolderInput, Trash2, UserPlus } from "lucide-react";

export function FileDetail({ recordId }: { recordId: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(fileRecordOptions(organizationId, recordId));
  const state = resourceState(query);
  if (state.status === "loading") return <RecordDetailLoading label="file" />;
  if (!state.data)
    return (
      <RecordDetailLayout name="File unavailable" archived={false}>
        <ResourceBoundary state={state} name="file" onRetry={() => void query.refetch()}>
          {() => null}
        </ResourceBoundary>
      </RecordDetailLayout>
    );
  return (
    <ResourceBoundary state={resourceState(query)} name="file" onRetry={() => void query.refetch()}>
      {(record) => <FileDetailContent key={record.entityId} record={record} />}
    </ResourceBoundary>
  );
}
function FileDetailContent({ record }: { record: LibraryRecord }) {
  const { organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<"rename" | "move" | "delete" | "share" | null>(null);
  const mutations = useFileLibraryMutations(organizationId);
  const previewKind = filePreviewKind(record.contentType);
  const preview = useQuery(
    filePreviewOptions(
      organizationId,
      record.entityType === "file" && previewKind === "text" ? record.entityId : undefined,
    ),
  );
  const access = useQuery({
    queryKey: [...queryKeys.fileLibrary(organizationId), "access", record.entityId],
    queryFn: ({ signal }) => getFileAccess(organizationId, record.entityId, signal),
    enabled: dialog === "share",
  });
  const sharing = useMutation({
    mutationFn: ({ actorId, level }: { actorId: string; level: PermissionLevel | null }) =>
      shareFileRecord(organizationId, record.entityId, actorId, level),
    onSuccess: () =>
      invalidateFileLibrary(client, organizationId, { recordIds: [record.entityId] }),
  });
  const owner = atLeast(record.level, "owner");
  const canEdit = atLeast(record.level, "edit");
  const file = record.entityType === "file";
  const sharedScope = file ? record.name : `${record.name} and its contents`;
  const open = (value: typeof dialog) => {
    mutations.update.reset();
    mutations.remove.reset();
    sharing.reset();
    setDialog(value);
  };
  return (
    <>
      <RecordDetailLayout
        name={record.name}
        archived={false}
        tools={{
          edit: canEdit ? { onEdit: () => open("rename"), disabled: false } : undefined,
          menu: owner ? (
            <FileActionsMenu
              onMove={() => open("move")}
              onDelete={() => open("delete")}
              onShare={record.accessEntityId === record.entityId ? () => open("share") : undefined}
            />
          ) : undefined,
        }}
        properties={
          <PropertyList>
            <Property label="Type">{fileType(record)}</Property>
            {file && <Property label="Size">{fileSize(record.size)}</Property>}
            <Property label="Modified">
              <Timestamp value={record.updatedAt} />
            </Property>
            <Property label="Access">
              <Button variant="property" onClick={() => open("share")}>
                View access
              </Button>
              <span className="text-xs text-muted-foreground">
                {record.accessEntityId === record.entityId ? (
                  "Managed on this item"
                ) : (
                  <Link
                    {...filesLink(organizationId, record.accessEntityId)}
                    className="underline-offset-4 hover:underline"
                  >
                    Inherited from top-level folder
                  </Link>
                )}
              </span>
            </Property>
          </PropertyList>
        }
      >
        {file ? (
          <RecordSection title="Preview">
            <ResourceBoundary
              state={resourceState(
                previewKind === "text"
                  ? preview
                  : { data: { text: null, truncated: false, image: previewKind === "image" } },
              )}
              name="preview"
              onRetry={() => void preview.refetch()}
            >
              {(data) => {
                if (data.text !== null)
                  return (
                    <>
                      <CodeBlock>
                        <CodeBlockContent wrap className="max-h-64">
                          {data.text}
                        </CodeBlockContent>
                      </CodeBlock>
                      {data.truncated && (
                        <p className="text-xs text-muted-foreground">
                          Preview truncated. Download the full file.
                        </p>
                      )}
                    </>
                  );
                const unavailable = (
                  <ContentNotice variant="inline" icon={File} title="Preview unavailable" />
                );
                if (data.image)
                  return (
                    <Image
                      src={fileImageUrl(organizationId, record.entityId)}
                      alt={record.name}
                      className="max-h-64 w-full rounded-lg object-contain"
                      fallback={unavailable}
                    />
                  );
                return unavailable;
              }}
            </ResourceBoundary>
            <Button variant="outline" size="sm" className="justify-self-start" asChild>
              <a href={fileDownloadUrl(organizationId, record.entityId)} download={record.name}>
                <Download aria-hidden="true" />
                Download
              </a>
            </Button>
          </RecordSection>
        ) : (
          <Button variant="outline" size="sm" asChild>
            <Link {...filesLink(organizationId, record.entityId)}>Open folder</Link>
          </Button>
        )}
        <RelatedPanel entityId={record.entityId} canEdit={canEdit} />
        <RecordActivity entityId={record.entityId} />
      </RecordDetailLayout>
      {dialog === "rename" && (
        <FileNameDialog
          record={record}
          pending={mutations.update.isPending}
          error={mutations.update.error}
          onClose={() => setDialog(null)}
          onSave={async (name) => {
            await mutations.update.mutateAsync({
              requestId: crypto.randomUUID(),
              recordId: record.entityId,
              name,
              confirmAccessChange: false,
            });
            setDialog(null);
          }}
        />
      )}
      {dialog === "move" && (
        <FileMoveDialog
          record={record}
          pending={mutations.update.isPending}
          error={mutations.update.error}
          onClose={() => setDialog(null)}
          onSave={async (parentFolderId) => {
            await mutations.update.mutateAsync({
              requestId: crypto.randomUUID(),
              recordId: record.entityId,
              parentFolderId,
              confirmAccessChange: true,
            });
            setDialog(null);
          }}
        />
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          title={`Delete ${record.name}?`}
          description="This removes the item from Files. Files already attached to other records remain there. Folders must be empty."
          confirmLabel="Delete item"
          destructive
          pending={mutations.remove.isPending}
          error={mutations.remove.error}
          onClose={() => setDialog(null)}
          onConfirm={() =>
            void mutations.remove
              .mutateAsync(record.entityId)
              .then(() => setDialog(null))
              .catch(() => {})
          }
        />
      )}
      {dialog === "share" && (
        <ShareAccessSheet
          name={record.name}
          idPrefix="file-access"
          description="Choose who can open this item. Folder access also applies to all its contents."
          effect={(person, level) =>
            level
              ? `${person} will be able to ${permissionVerbs[level]} ${sharedScope}.`
              : `${person} will lose direct access to ${sharedScope}.`
          }
          canManage={owner && record.accessEntityId === record.entityId}
          accessNote={
            record.accessEntityId === record.entityId ? (
              "Direct access · These people’s agents use the same access."
            ) : (
              <Link
                {...filesLink(organizationId, record.accessEntityId)}
                onClick={() => setDialog(null)}
                className="underline underline-offset-4"
              >
                Inherited from top-level folder · Open folder to manage access
              </Link>
            )
          }
          loading={access.isPending}
          loadError={access.error}
          onRetry={() => void access.refetch()}
          people={access.data?.people ?? []}
          members={access.data?.members ?? []}
          pending={sharing.isPending}
          onSave={async (actorId, level) => {
            await sharing.mutateAsync({ actorId, level });
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

function FileActionsMenu({
  onMove,
  onShare,
  onDelete,
}: {
  onMove: () => void;
  onShare?: () => void;
  onDelete: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<(() => void) | null>(null);
  return (
    <DropdownMenu>
      <MoreActionsTrigger triggerRef={trigger} />
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const action = pending.current;
          pending.current = null;
          if (!action) return;
          event.preventDefault();
          trigger.current?.focus();
          action();
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            pending.current = onMove;
          }}
        >
          <FolderInput aria-hidden="true" />
          Move
        </DropdownMenuItem>
        {onShare && (
          <DropdownMenuItem
            onSelect={() => {
              pending.current = onShare;
            }}
          >
            <UserPlus aria-hidden="true" />
            Share
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            pending.current = onDelete;
          }}
        >
          <Trash2 aria-hidden="true" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function FileNameDialog({
  record,
  pending,
  error,
  onSave,
  onClose,
}: {
  record?: LibraryRecord;
  pending: boolean;
  error: Error | null;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const form = useForm({
    defaultValues: { name: record?.name ?? "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: fileNameFormSchema },
    onSubmit: ({ value }) => onSave(fileNameFormSchema.parse(value).name).catch(() => {}),
  });
  const empty = useSelector(form.store, (state) => !state.values.name.trim());
  return (
    <FormDialog
      title={record ? "Rename" : "New folder"}
      saveLabel={record ? "Save" : "Create folder"}
      description={null}
      pending={pending}
      error={error}
      disabled={empty}
      onClose={onClose}
      onSubmit={() => form.handleSubmit()}
    >
      <form.Field name="name">
        {(field) => (
          <FormTextField field={field} id="file-name" label="Name" autoFocus maxLength={255} />
        )}
      </form.Field>
    </FormDialog>
  );
}
function FileMoveDialog({
  record,
  pending,
  error,
  onSave,
  onClose,
}: {
  record: LibraryRecord;
  pending: boolean;
  error: Error | null;
  onSave: (parentFolderId: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const form = useForm({
    defaultValues: { folder: "" },
    onSubmit: ({ value }) => onSave(value.folder || null).catch(() => {}),
  });
  return (
    <FormDialog
      title={`Move ${record.name}`}
      saveLabel="Move item"
      description="Choose a destination, or leave it empty for My files. This item and its contents will use the destination’s access. Moving to the root makes it private to you."
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => form.handleSubmit()}
    >
      <form.Field name="folder">
        {(field) => (
          <RecordPicker
            kinds={["file_folder"]}
            label="Destination folder"
            editable
            excludeIds={[record.entityId]}
            value={field.state.value}
            onChange={field.handleChange}
          />
        )}
      </form.Field>
    </FormDialog>
  );
}
