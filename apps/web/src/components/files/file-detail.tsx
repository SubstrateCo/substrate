import { filePreviewKind, type LibraryRecord } from "@substrate/contracts/files/library";
import { isMarkdownFile } from "@substrate/contracts/files/markdown";
import { videoContentType } from "@substrate/contracts/files/media";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useRef } from "react";

import { canMoveFile } from "./file-move-rules";
import { fileType } from "./file-presentation";
import { useRecentFile } from "./file-shortcuts";
import { useFileActions } from "./use-file-actions";
import { fileDownloadUrl, fileImageUrl, filePlaybackUrl } from "@/api/files/library";
import { MarkdownPreview } from "@/components/attachments/markdown-preview";
import { MediaPlayer } from "@/components/attachments/media-player";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { LabelPicker } from "@/components/labels/label-picker";
import { Property, PropertyList, RecordSection } from "@/components/layout/record-section";
import { RecordActivity } from "@/components/records/activity/record-activity";
import {
  RecordActionsMenu,
  RecordDetailLayout,
  RecordDetailLoading,
  type RecordTool,
} from "@/components/records/detail/record-detail-layout";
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
} from "@/queries/files/library";
import { useLabelMutation } from "@/queries/labels";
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
  useRecentFile(record.entityId);
  const { organizationId } = useWorkspaceScope();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const { open, dialogs, canEdit, canDelete, canShare } = useFileActions(record);
  const directAccess = record.accessEntityId === record.entityId;
  const file = record.entityType === "file";
  const labels = useLabelMutation(organizationId);
  const labelIds = record.labels?.map((label) => label.id) ?? [];
  const tools: RecordTool[] = [];
  if (canMoveFile(record))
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
            <FolderLocation organizationId={organizationId} record={record} />
            {file && <Property label="Size">{formatFileSize(record.size)}</Property>}
            {file && (
              <Property label="Labels">
                <LabelPicker
                  organizationId={organizationId}
                  value={labelIds}
                  disabled={!canEdit || labels.isPending}
                  onChange={
                    canEdit
                      ? (ids) => {
                          const add = ids.filter((id) => !labelIds.includes(id));
                          const remove = labelIds.filter((id) => !ids.includes(id));
                          labels.mutate({
                            action: "assign",
                            recordId: record.entityId,
                            add: add.length ? add : undefined,
                            remove: remove.length ? remove : undefined,
                          });
                        }
                      : undefined
                  }
                />
              </Property>
            )}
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
          <FilePreview organizationId={organizationId} record={record} />
        ) : (
          <Button variant="outline" size="sm" asChild>
            <Link {...filesLink(organizationId, record.entityId)}>Open folder</Link>
          </Button>
        )}
        <RelatedPanel entityId={record.entityId} canEdit={canEdit} />
        <RecordActivity entityId={record.entityId} />
      </RecordDetailLayout>
      {dialogs}
    </>
  );
}

function FolderLocation({
  organizationId,
  record,
}: {
  organizationId: string;
  record: LibraryRecord;
}) {
  if (!record.parentFolderId || !record.path?.length) return null;
  return (
    <Property label="Location">
      <Link
        {...filesLink(organizationId, record.parentFolderId)}
        className="wrap-anywhere underline-offset-4 hover:underline"
      >
        {record.path.map((folder) => folder.name).join(" / ")}
      </Link>
    </Property>
  );
}

function FilePreview({
  organizationId,
  record,
}: {
  organizationId: string;
  record: LibraryRecord;
}) {
  const previewKind = filePreviewKind(record.contentType, record.name);
  const preview = useQuery(
    filePreviewOptions(organizationId, previewKind === "text" ? record.entityId : undefined),
  );
  return (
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
  );
}
