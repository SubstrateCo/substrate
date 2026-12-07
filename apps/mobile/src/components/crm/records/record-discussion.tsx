import { formatRelativeTime } from "@substrate/contracts/format/date";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { View } from "react-native";

import { MessageBody } from "@/components/messaging/messages/message-body";
import { MessageAvatar } from "@/components/messaging/messages/message-row";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import {
  useMessageContexts,
  useMessageHistory,
} from "@/features/messaging/queries/messages/use-messages";
import {
  resolveReferences,
  type ResolvedReference,
} from "@/features/messaging/references/resolve-references";
import { errorText } from "@/features/records/format";
import { recordQueries } from "@/features/records/queries";
import { recordRequests } from "@/features/records/requests";
import type { OnOpenConversation, OnOpenRecord } from "@/features/records/types";
import { DetailSection } from "@/features/records/ui/rows";
import { SectionQuery } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";
import { ArrowUpRight, Bell, BellOff, MessageCircle } from "lucide-react-native";

const previewLimit = 5;

/**
 * A record's own discussion, as the web record sheets show it: its newest messages, a link to the
 * full conversation that opens the discussion on first use, and Follow.
 */
export function RecordDiscussion({
  scope,
  entityId,
  archived = false,
  conversationId: known,
  onOpenConversation,
  onOpenRecord,
}: {
  scope: QueryScope;
  entityId: string;
  archived?: boolean;
  /** Skips the lookup when the record's read already names its discussion. */
  conversationId?: string | null;
  onOpenConversation?: OnOpenConversation;
  onOpenRecord: OnOpenRecord;
}) {
  const client = useQueryClient();
  const lookup = useQuery({
    ...recordQueries.recordDiscussion(scope, entityId),
    enabled: known === undefined,
  });
  const conversationId = known === undefined ? (lookup.data?.conversationId ?? null) : known;
  const open = useMutation({
    mutationFn: () => recordRequests.discussion({ organizationId: scope.organizationId, entityId }),
    onSuccess: ({ conversationId: opened }) => {
      void client.invalidateQueries({
        queryKey: recordQueries.recordDiscussion(scope, entityId).queryKey,
      });
      onOpenConversation?.(opened);
    },
    onError: (error) =>
      captureToast().error(errorText(error, "Couldn't open this discussion. Try again.")),
  });
  return (
    <DetailSection title="Discussion">
      {conversationId ? (
        <DiscussionMessages
          organizationId={scope.organizationId}
          conversationId={conversationId}
          onOpenRecord={onOpenRecord}
        />
      ) : (
        <SectionQuery
          pending={known === undefined && lookup.isPending}
          error={lookup.error}
          noun="discussion"
          onRetry={() => void lookup.refetch()}
          emptyText="No messages yet"
        >
          {null}
        </SectionQuery>
      )}
      <View className="flex-row items-center gap-2 px-2 pb-2">
        {onOpenConversation && (conversationId || !archived) ? (
          <Button
            variant="link"
            size="sm"
            role="link"
            disabled={open.isPending}
            onPress={() => {
              if (conversationId) onOpenConversation(conversationId);
              else open.mutate();
            }}
          >
            {conversationId ? null : <Icon as={MessageCircle} className="size-4 text-primary" />}
            <Text>View full conversation</Text>
            <Icon as={ArrowUpRight} className="size-4 text-primary" />
          </Button>
        ) : null}
        <View className="flex-1" />
        {conversationId || !archived ? <FollowRecord scope={scope} entityId={entityId} /> : null}
      </View>
    </DetailSection>
  );
}

function DiscussionMessages({
  organizationId,
  conversationId,
  onOpenRecord,
}: {
  organizationId: string;
  conversationId: string;
  onOpenRecord: OnOpenRecord;
}) {
  const history = useMessageHistory(organizationId, conversationId);
  const latest = history.messages.filter((message) => !message.threadId).slice(-previewLimit);
  const context = useMessageContexts(organizationId, conversationId, latest.length ? [latest] : []);
  const canOpen = (reference: ResolvedReference) => reference.destination?.type === "record";
  const openReference = (reference: ResolvedReference) => {
    if (reference.destination?.type === "record") onOpenRecord(reference.destination.target);
  };
  return (
    <SectionQuery
      pending={history.query.isPending}
      error={history.query.error}
      noun="discussion"
      onRetry={() => void history.query.refetch()}
      emptyText={latest.length ? null : "No messages yet"}
    >
      <View className="gap-4 px-4 py-3">
        {latest.map((message) => (
          <View key={message.id} className="flex-row gap-2">
            <MessageAvatar message={message} />
            <View className="min-w-0 flex-1">
              <View className="flex-row items-baseline gap-2">
                <Text numberOfLines={1} className="shrink text-xs font-medium">
                  {message.authorName}
                </Text>
                <Text className="text-xs text-muted-foreground">
                  {formatRelativeTime(message.createdAt)}
                </Text>
              </View>
              {message.deletedAt ? (
                <Text className="text-sm italic text-muted-foreground">Message deleted</Text>
              ) : (
                <View className="max-h-16 overflow-hidden">
                  <MessageBody
                    body={
                      message.body || (message.attachments.length ? "Shared an attachment" : "")
                    }
                    references={resolveReferences(context.byMessage.get(message.id))}
                    loading={context.loading}
                    canOpen={canOpen}
                    onOpen={openReference}
                  />
                </View>
              )}
            </View>
          </View>
        ))}
      </View>
    </SectionQuery>
  );
}

/** Follows or unfollows a record: its discussion's comments notify the person only while followed. */
function FollowRecord({ scope, entityId }: { scope: QueryScope; entityId: string }) {
  const client = useQueryClient();
  const options = recordQueries.following(scope, entityId);
  const state = useQuery(options);
  const follow = useMutation({
    mutationFn: (following: boolean) =>
      recordRequests.follow({ organizationId: scope.organizationId, entityId, following }),
    onSuccess: (_result, following) =>
      client.setQueryData(options.queryKey, { following, explicit: true }),
    onError: (error) =>
      captureToast().error(errorText(error, "Couldn't change following. Try again.")),
  });
  if (!state.data) return null;
  const following = state.data.following;
  return (
    <Button
      variant="ghost"
      size="icon"
      accessibilityLabel={following ? "Unfollow" : "Follow"}
      accessibilityState={{ selected: following, disabled: follow.isPending }}
      disabled={follow.isPending}
      onPress={() => {
        haptic("selection");
        follow.mutate(!following);
      }}
    >
      <Icon as={following ? BellOff : Bell} className="size-5 text-foreground" />
    </Button>
  );
}
