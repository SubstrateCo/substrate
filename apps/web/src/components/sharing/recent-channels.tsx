import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { conversationLabel } from "@/lib/messaging/conversations";
import { ChevronRight } from "lucide-react";

export type RecentShareChannel = {
  organizationId: string;
  organizationName: string;
  conversationId: string;
  name: string;
  private: boolean;
  external: boolean;
};

export function RecentChannels({
  channels,
  loading,
  failed,
  disabled,
  workspaceId,
  conversationId,
  onSelect,
  onRetry,
}: {
  channels: RecentShareChannel[];
  loading: boolean;
  failed: boolean;
  disabled: boolean;
  workspaceId: string;
  conversationId: string;
  onSelect: (channel: RecentShareChannel) => void;
  onRetry: () => void;
}) {
  if (!loading && !failed && !channels.length) return null;
  return (
    <section className="space-y-2" aria-labelledby="recent-share-channels">
      <Heading level={2} variant="label" id="recent-share-channels">
        Recent channels
      </Heading>
      {failed && (
        <ErrorState
          variant="compact"
          title="Couldn’t load recent channels"
          description="You can still choose a workspace and conversation below."
          onRetry={onRetry}
        />
      )}
      {!failed && loading && (
        <LoadingState variant="compact" rows={2} label="Loading recent channels" />
      )}
      {!failed && !loading && (
        <ul className="-mx-2.5 space-y-0.5">
          {channels.map((channel) => (
            <li key={`${channel.organizationId}:${channel.conversationId}`}>
              <Item asChild size="xs">
                <button
                  type="button"
                  className="text-left hover:bg-row-hover disabled:pointer-events-none disabled:opacity-60 aria-pressed:bg-row-selected aria-pressed:text-row-selected-foreground"
                  aria-label={`Choose ${channel.name} in ${channel.organizationName}`}
                  aria-pressed={
                    workspaceId === channel.organizationId &&
                    conversationId === channel.conversationId
                  }
                  disabled={disabled}
                  onClick={() => onSelect(channel)}
                >
                  <ConversationKindIcon kind="channel" private={channel.private} />
                  <ItemContent>
                    <ItemTitle>{conversationLabel({ ...channel, kind: "channel" })}</ItemTitle>
                    <ItemDescription>
                      {channel.organizationName}
                      {channel.external ? " · External" : ""}
                    </ItemDescription>
                  </ItemContent>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                </button>
              </Item>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
