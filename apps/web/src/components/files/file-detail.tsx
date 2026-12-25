import { recordCapabilities } from "@substrate/contracts/access/capabilities";
import { permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";
import {
  fileNameFormSchema,
  filePreviewKind,
  type LibraryRecord,
} from "@substrate/contracts/files/library";
import { isMarkdownFile } from "@substrate/contracts/files/markdown";
import { videoContentType } from "@substrate/contracts/files/media";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useRef, useState } from "react";

import { fileType } from "./file-presentation";
import {
  fileDownloadUrl,
  fileImageUrl,
  filePlaybackUrl,
  getFileAccess,
  shareFileRecord,
} from "@/api/files/library";
import { MarkdownPreview } from "@/components/attachments/markdown-preview";
import { MediaPlayer } from "@/components/attachments/media-player";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { Property, PropertyList, RecordSection } from "@/components/layout/record-section";
import { RecordActivity } from "@/components/records/activity/record-activity";
import {
  RecordActionsMenu,
  RecordDetailLayout,
  RecordDetailLoading,
  type RecordTool,
} from "@/components/records/detail/record-detail-layout";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { RecordPicker } from "@/components/records/record-picker";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import { Image } from "@/components/ui/image";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { formatFileSize } from "@/lib/files/format-size";
import { filesLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import {
  cachedLibraryRecord,
  filePreviewOptions,
  fileRecordOptions,
  invalidateFileLibrary,
  useFileLibraryMutations,
} from "@/queries/files/library";
import { queryKeys } from "@/queries/keys";
import { Download, File, FolderInput, Trash2, UserPlus } from "lucide-react";

export function FileDetail({ recordId }: { recordId: string }) {
  const { organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const query = useQuery({
    ...fileRecordOptions(organizationId, recordId),
    placeholderData: () => cachedLibraryRecord(client, organizationId, recordId),
  });
  const state = resourceState(query);
  if (state.status === "loading") return <RecordDetailLoading label="file" />;
  const content = (
    <ResourceBoundary state={state} name="file" onRetry={() => void query.refetch()}>
      {(record) => <FileDetailContent key={record.entityId} record={record} />}
    </ResourceBoundary>
  );
  return state.data ? (
    content
  ) : (
    <RecordDetailLayout name="File unavailable" archived={false}>
      {content}
    </RecordDetailLayout>
  );
}

function FileDetailContent({ record }: { record: LibraryRecord }) {
  const { organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"rename" | "move" | "delete" | "share" | null>(null);
  const [moveFolder, setMoveFolder] = useState("");
  const mutations = useFileLibraryMutations(organizationId);
  const previewKind = filePreviewKind(record.contentType, record.name);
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
  const directAccess = record.accessEntityId === record.entityId;
  const {
    canManageAccess: owner,
    canEdit,
    canDelete,
    canShare,
  } = recordCapabilities(record.entityType, {
    level: record.level,
    archived: record.archived,
    inherited: !directAccess,
  });
  const file = record.entityType === "file";
  const sharedScope = file ? record.name : `${record.name} and its contents`;
  const close = () => setDialog(null);
  const save = async (change: { name: string } | { parentFolderId: string | null }) => {
    await mutations.update.mutateAsync({
      requestId: crypto.randomUUID(),
      recordId: record.entityId,
      confirmAccessChange: owner && "parentFolderId" in change,
      ...change,
    });
    close();
  };
  const open = (value: typeof dialog) => {
    mutations.update.reset();
    mutations.remove.reset();
    sharing.reset();
    if (value === "move") setMoveFolder("");
    setDialog(value);
  };
  const tools: RecordTool[] = [];
  if (owner || (canEdit && !directAccess))
    tools.push({
      label: "Move",
      icon: <FolderInput aria-hidden="true" />,
      onSelect: () => open("move"),
    });
  if (canShare)
    tools.push({
      label: "Share",
      icon: <UserPlus aria-hidden="true" />,
      onSelect: () => open("share"),
    });
  return (
    <>
      <RecordDetailLayout
        name={record.name}
        archived={record.archived}
        tools={{
          edit: canEdit ? { onEdit: () => open("rename"), disabled: false } : undefined,
          menu:
            tools.length || canDelete ? (
              <RecordActionsMenu
                triggerRef={menuTrigger}
                tools={tools}
                finalAction={
                  canDelete
                    ? {
                        label: "Delete",
                        icon: <Trash2 aria-hidden="true" />,
                        variant: "destructive",
                        onSelect: () => open("delete"),
                      }
                    : null
                }
              />
            ) : undefined,
        }}
        properties={
          <PropertyList>
            <Property label="Type">{fileType(record)}</Property>
            {file && <Property label="Size">{formatFileSize(record.size)}</Property>}
            <Property label="Modified">
              <Timestamp value={record.updatedAt} />
            </Property>
            <Property label="Access">
              <Button variant="property" onClick={() => open("share")}>
                View access
              </Button>
              <span className="text-xs text-muted-foreground">
                {directAccess ? (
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
          <RecordSection
            title="Preview"
            actions={
              <Button variant="ghost" size="sm" asChild>
                <a href={fileDownloadUrl(organizationId, record.entityId)} download={record.name}>
                  <Download aria-hidden="true" />
                  Download
                </a>
              </Button>
            }
          >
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
                if (previewKind === "audio" || previewKind === "video")
                  return (
                    <MediaPlayer
                      src={filePlaybackUrl(organizationId, record.entityId)}
                      filename={record.name}
                      contentType={
                        videoContentType(record.contentType, record.name) ?? record.contentType!
                      }
                    />
                  );
                if (data.text !== null && isMarkdownFile(record.contentType, record.name))
                  return <MarkdownPreview text={data.text} truncated={data.truncated} />;
                if (data.text !== null)
                  return (
                    <>
                      <CodeBlock wrap viewport="expanded">
                        <CodeBlockContent>{data.text}</CodeBlockContent>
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
                return data.image ? (
                  <div className="flex h-64 items-center justify-center overflow-hidden rounded-lg bg-inset">
                    <Image
                      src={fileImageUrl(organizationId, record.entityId, record.updatedAt)}
                      alt={record.name}
                      layout="bounded"
                      fit="contain"
                      fallback={unavailable}
                    />
                  </div>
                ) : (
                  unavailable
                );
              }}
            </ResourceBoundary>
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
        <NameDialog
          title="Rename"
          saveLabel="Save"
          field={{ id: "file-name", label: "Name", maxLength: 255, autoFocus: true }}
          schema={fileNameFormSchema}
          name={record.name}
          requireName
          pending={mutations.update.isPending}
          error={mutations.update.error}
          onClose={close}
          onSave={(name) => save({ name })}
        />
      )}
      {dialog === "move" && canEdit && (
        <FormDialog
          title={`Move ${record.name}`}
          saveLabel="Move item"
          description={
            owner
              ? "Choose a destination, or leave it empty for My files. This item and its contents will use the destination’s access. Moving to the root makes it private to you."
              : "Choose a destination in the same top-level folder. Access stays the same."
          }
          disabled={!moveFolder && (!owner || directAccess)}
          pending={mutations.update.isPending}
          error={mutations.update.error}
          onClose={close}
          onSubmit={() => {
            if (!moveFolder && (!owner || directAccess)) return;
            void save({ parentFolderId: moveFolder || null }).catch(() => {});
          }}
        >
          <RecordPicker
            kinds={["file_folder"]}
            label="Destination folder"
            editable
            accessRootId={owner ? undefined : record.accessEntityId}
            excludeIds={
              record.parentFolderId ? [record.entityId, record.parentFolderId] : [record.entityId]
            }
            value={moveFolder}
            onChange={setMoveFolder}
          />
        </FormDialog>
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          title={`Delete ${record.name}?`}
          description="This removes the item from Files. Files already attached to other records remain there. Folders must be empty."
          confirmLabel="Delete item"
          destructive
          pending={mutations.remove.isPending}
          error={mutations.remove.error}
          onClose={close}
          onConfirm={() =>
            void mutations.remove
              .mutateAsync(record.entityId)
              .then(close)
              .catch(() => {})
          }
        />
      )}
      {dialog === "share" && (
        <ShareAccessSheet
          name={record.name}
          recordType={record.entityType}
          description="Choose who can open this item. Folder access also applies to all its contents."
          effect={(person, level) =>
            level
              ? `${person} will be able to ${permissionVerbs[level]} ${sharedScope}.`
              : `${person} will lose direct access to ${sharedScope}.`
          }
          canManage={canShare}
          accessNote={
            directAccess ? (
              "Direct access · These people’s agents use the same access."
            ) : (
              <Link
                {...filesLink(organizationId, record.accessEntityId)}
                onClick={close}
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
          onClose={close}
        />
      )}
    </>
  );
}
