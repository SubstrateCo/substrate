import type { TaskStatus } from "@substrate/contracts/tasks";
import { assignableActors } from "@substrate/contracts/tasks/project-access";
import { hiddenTaskInline } from "@substrate/contracts/tasks/task-list";

import { useState } from "react";
import { View } from "react-native";

import { TaskForm } from "../task-form";
import { AttachmentDrafts } from "@/components/messaging/composer/attachment-drafts";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { pickDocuments, pickPhotos } from "@/features/messaging/composer/pick-files";
import { useAttachmentUploads } from "@/features/messaging/composer/use-attachment-uploads";
import { useTasksWrite } from "@/features/records/queries";
import type { ProjectDetail } from "@/features/records/requests";
import { ActionSheet } from "@/features/records/ui/sheet";
import type { QueryScope } from "@/queries/keys";
import { Paperclip } from "lucide-react-native";

/**
 * Creates a task or a subtask in a project, with files attached as it is created, as the web
 * "New task" dialog does.
 */
export function TaskCreate({
  scope,
  detail,
  parentTaskEntityId,
  initialStatus,
  onCreated,
  onClose,
}: {
  scope: QueryScope;
  detail: ProjectDetail;
  parentTaskEntityId?: string;
  initialStatus?: TaskStatus;
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const write = useTasksWrite(scope);
  const uploads = useAttachmentUploads();
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<string>();
  const parentTitle = parentTaskEntityId
    ? (detail.tasks.find((task) => task.entityId === parentTaskEntityId)?.title ?? hiddenTaskInline)
    : undefined;
  const place = parentTaskEntityId
    ? `In ${detail.project.name}, under ${parentTitle}`
    : `In ${detail.project.name}`;
  const pick = async (picker: typeof pickDocuments) => {
    try {
      setPickError(undefined);
      uploads.add(await picker());
    } catch {
      setPickError("Couldn't open your files. Check the app's access in Settings.");
    }
  };
  return (
    <TaskForm
      parentTitle={parentTitle}
      place={place}
      initialStatus={initialStatus}
      actors={assignableActors(detail)}
      currentActorEntityId={detail.currentActorEntityId}
      pending={write.isPending}
      error={write.error}
      ready={!uploads.items.length || uploads.ready}
      onClose={() => {
        uploads.clear();
        onClose();
      }}
      onSubmit={(draft) =>
        write.mutate(
          {
            action: "createTask",
            projectEntityId: detail.project.entityId,
            ...draft,
            parentTaskEntityId,
            attachmentFileIds: uploads.fileIds,
          },
          { onSuccess: ({ id }) => onCreated(id) },
        )
      }
      attachments={
        <View className="gap-2 rounded-lg border border-dashed border-border p-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-xs text-muted-foreground">Up to 5 MiB each</Text>
            <Button
              variant="outline"
              size="sm"
              disabled={write.isPending}
              onPress={() => setPicking(true)}
            >
              <Icon as={Paperclip} className="size-4 text-foreground" />
              <Text>Attach files</Text>
            </Button>
          </View>
          <AttachmentDrafts
            items={uploads.items}
            disabled={write.isPending}
            onRetry={(key) => uploads.retry(key)}
            onRemove={(key) => uploads.remove(key)}
          />
          {(uploads.limitError ?? pickError) ? (
            <Text className="text-xs text-destructive">{uploads.limitError ?? pickError}</Text>
          ) : null}
          {picking ? (
            <ActionSheet
              title="Attach files"
              onClose={() => setPicking(false)}
              actions={[
                { label: "Photo library", onPress: () => void pick(pickPhotos) },
                { label: "Files", onPress: () => void pick(pickDocuments) },
              ]}
            />
          ) : null}
        </View>
      }
    />
  );
}
