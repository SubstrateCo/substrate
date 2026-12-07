import type { LibraryRecord } from "@substrate/contracts/files/library";
import { fileSize, fileType } from "@substrate/contracts/files/presentation";
import { formatRelativeTime } from "@substrate/contracts/format/date";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { ScrollView, View } from "react-native";

import { fileCapabilities, FileActionSheets, useFileActions } from "./file-actions";
import { fileIcon } from "./file-icon";
import { ImageViewer } from "./zoomable-image";
import { CrmActivityLog } from "@/components/crm/crm-activity";
import { RecordConnections } from "@/components/crm/records/record-connections";
import { RecordDiscussions } from "@/components/crm/records/record-discussions";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Image } from "@/components/ui/image";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { filesQueries } from "@/features/files/queries";
import { openFolder } from "@/features/files/routes";
import { useFileImage } from "@/features/files/use-file-image";
import { useShareFile } from "@/features/files/use-share-file";
import { errorText, isAccessError } from "@/features/records/format";
import { recordLinkActions } from "@/features/records/record-links/record-tools";
import type { OnOpenConversation, OnOpenRecord } from "@/features/records/types";
import { DetailHeader } from "@/features/records/ui/layout";
import { DetailSection, Property } from "@/features/records/ui/rows";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";
import { Download, File, FolderOpen, Unlink } from "lucide-react-native";

/** A file or folder's details as a pushed screen: what the web shows in its record sheet. */
export function FileDetail({
  scope,
  recordId,
  onClose,
  onOpenRecord,
  onOpenConversation,
}: {
  scope: QueryScope;
  recordId: string;
  onClose: () => void;
  onOpenRecord: OnOpenRecord;
  onOpenConversation: OnOpenConversation;
}) {
  const query = useQuery(filesQueries.record(scope, recordId));
  if (query.isPending)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="File" title="Loading…" onClose={onClose} />
        <LoadingRows label="Loading file" />
      </View>
    );
  if (!query.data)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="File" title="File unavailable" onClose={onClose} />
        {isAccessError(query.error) ? (
          <EmptyState
            icon={Unlink}
            title="File unavailable"
            description="It may have been deleted, or you may not have access."
          />
        ) : (
          <ErrorState error={query.error} noun="file" onRetry={() => void query.refetch()} />
        )}
      </View>
    );
  return (
    <FileDetailContent
      key={query.data.entityId}
      scope={scope}
      record={query.data}
      onClose={onClose}
      onOpenRecord={onOpenRecord}
      onOpenConversation={onOpenConversation}
    />
  );
}

function FileDetailContent({
  scope,
  record,
  onClose,
  onOpenRecord,
  onOpenConversation,
}: {
  scope: QueryScope;
  record: LibraryRecord;
  onClose: () => void;
  onOpenRecord: OnOpenRecord;
  onOpenConversation: OnOpenConversation;
}) {
  const actions = useFileActions();
  const can = fileCapabilities(record);
  const file = record.entityType === "file";
  const kind = file ? "File" : "Folder";
  const direct = record.accessEntityId === record.entityId;
  return (
    <View className="flex-1 bg-surface" testID="file-detail">
      <DetailHeader
        kind={kind}
        title={record.name}
        icon={fileIcon(record)}
        onClose={onClose}
        onEdit={can.canEdit ? () => actions.open("rename", record) : undefined}
        actions={[
          ...(can.canMove ? [{ label: "Move", onPress: () => actions.open("move", record) }] : []),
          ...(can.canShare
            ? [{ label: "Share", onPress: () => actions.open("share", record) }]
            : []),
          ...recordLinkActions(scope.organizationId, {
            kind: file ? "file" : "file_folder",
            id: record.entityId,
          }),
          ...(can.canDelete
            ? [
                {
                  label: "Delete",
                  destructive: true,
                  onPress: () => actions.open("delete", record),
                },
              ]
            : []),
        ]}
      />
      <ScrollView contentContainerClassName="pb-10">
        <View className="pt-2">
          <Property label="Type" value={fileType(record)} />
          {file ? <Property label="Size" value={fileSize(record.size)} /> : null}
          <Property label="Modified" value={formatRelativeTime(record.updatedAt)} />
          <Property
            label="Access"
            value={`View access · ${direct ? "Managed on this item" : "Inherited from top-level folder"}`}
            onPress={() => actions.open("share", record)}
          />
        </View>
        {file ? (
          <FilePreview scope={scope} record={record} />
        ) : (
          <View className="px-4 pt-4">
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onPress={() => openFolder(record.entityId)}
            >
              <Icon as={FolderOpen} className="size-4 text-foreground" />
              <Text>Open folder</Text>
            </Button>
          </View>
        )}
        <RecordConnections
          scope={scope}
          entityId={record.entityId}
          editable={can.canEdit}
          onOpenRecord={onOpenRecord}
        />
        <RecordDiscussions
          scope={scope}
          entityId={record.entityId}
          onOpenConversation={onOpenConversation}
        />
        <CrmActivityLog scope={scope} entityId={record.entityId} />
      </ScrollView>
      <FileActionSheets
        scope={scope}
        actions={actions}
        onOpenFolder={(id) => openFolder(id)}
        onDeleted={onClose}
      />
    </View>
  );
}

function FilePreview({ scope, record }: { scope: QueryScope; record: LibraryRecord }) {
  const preview = useQuery(filesQueries.preview(scope, record.entityId));
  const image = useFileImage(scope, preview.data?.image ? record.entityId : undefined);
  const share = useShareFile(scope);
  const [viewing, setViewing] = useState(false);
  const unavailable = (
    <View className="flex-row items-center gap-2 px-4 py-3">
      <Icon as={File} className="size-4 text-muted-foreground" />
      <Text className="text-sm text-muted-foreground">Preview unavailable</Text>
    </View>
  );
  let body = unavailable;
  if (preview.isPending) body = <LoadingRows rows={2} label="Loading preview" />;
  else if (preview.error)
    body = (
      <ErrorState
        compact
        error={preview.error}
        noun="preview"
        onRetry={() => void preview.refetch()}
      />
    );
  else if (preview.data.text !== null)
    body = (
      <View className="gap-2 px-4 pt-2">
        <ScrollView
          nestedScrollEnabled
          className="max-h-64 rounded-lg bg-inset"
          contentContainerClassName="p-3"
        >
          <Text selectable className="font-mono text-xs/relaxed text-foreground">
            {preview.data.text}
          </Text>
        </ScrollView>
        {preview.data.truncated ? (
          <Text className="text-xs text-muted-foreground">
            Preview truncated. Download the full file.
          </Text>
        ) : null}
      </View>
    );
  else if (preview.data.image && !image.failed)
    body = (
      <View className="px-4 pt-2">
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel={`View ${record.name}`}
          disabled={!image.uri}
          onPress={() => setViewing(true)}
          className="h-64 w-full overflow-hidden rounded-lg bg-inset"
        >
          {image.uri ? (
            <Image
              source={{ uri: image.uri }}
              contentFit="contain"
              accessibilityLabel={record.name}
              className="size-full"
            />
          ) : null}
        </Pressable>
      </View>
    );
  return (
    <DetailSection title="Preview">
      {body}
      <View className="px-4 pt-3">
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={share.isPending}
          accessibilityHint="Opens the share sheet to save the file or open it in another app"
          onPress={() => {
            const feedback = captureToast();
            share.mutate(record, {
              onError: (error) =>
                feedback.error(errorText(error, "Couldn't download this file. Try again.")),
            });
          }}
        >
          <Icon as={Download} className="size-4 text-foreground" />
          <Text>{share.isPending ? "Downloading." : "Download"}</Text>
        </Button>
      </View>
      {viewing && image.uri ? (
        <ImageViewer uri={image.uri} label={record.name} onClose={() => setViewing(false)} />
      ) : null}
    </DetailSection>
  );
}
