import { readResult } from "@substrate/contracts/http-result";

import { useQuery } from "@tanstack/react-query";

import { View } from "react-native";

import { api } from "@/api/client";
import { MessageAttachments } from "@/components/messaging/messages/message-attachments";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { OnOpenConversation } from "@/features/records/types";
import { DetailSection } from "@/features/records/ui/rows";
import { queryKeys, type QueryScope } from "@/queries/keys";

/**
 * The files of the message a task was created from, as the web "Source message files" section. Only
 * people who can open that message see them; the section hides when there are none.
 */
export function TaskSourceFiles({
  scope,
  projectEntityId,
  taskEntityId,
  onOpenConversation,
}: {
  scope: QueryScope;
  projectEntityId: string;
  taskEntityId: string;
  onOpenConversation?: OnOpenConversation;
}) {
  const target = { organizationId: scope.organizationId, projectEntityId, taskEntityId };
  const query = useQuery({
    queryKey: [...queryKeys.detail(scope, "tasks", taskEntityId), "source-files", target],
    queryFn: ({ signal }) =>
      readResult(api.files.attachments.tasks.source.$get({ query: target }, { init: { signal } })),
    retry: false,
  });
  const source = query.data?.source;
  if (!source || !query.data?.attachments.length) return null;
  return (
    <DetailSection title="Source message files">
      <View className="gap-2 px-4 py-3">
        <Text className="text-xs text-muted-foreground">
          Only people who can open the source message see these files.
        </Text>
        <MessageAttachments
          attachments={query.data.attachments.map((file) => ({
            ...file,
            messageId: source.messageId,
          }))}
          target={{
            organizationId: scope.organizationId,
            conversationId: source.conversationId,
            messageId: source.messageId,
          }}
        />
        {onOpenConversation ? (
          <Button
            variant="link"
            size="sm"
            className="self-start px-0"
            onPress={() => onOpenConversation(source.conversationId, source.messageId)}
          >
            <Text>Open source message</Text>
          </Button>
        ) : null}
      </View>
    </DetailSection>
  );
}
