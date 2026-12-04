import type { SharedConversationStatus } from "@substrate/contracts/messaging/sharing";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { isAccessFailure } from "@/api/access-failure";
import type { SharedConversation, SharingRequest } from "@/api/messaging/sharing";
import { ConnectionSettings } from "@/components/connections/connection-settings";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { SettingsPanel } from "@/components/layout/settings-page";
import { SettingsCard } from "@/components/layout/settings-section";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { SharingManager } from "@/components/messaging/sharing/sharing-manager";
import { Button } from "@/components/ui/button";
import { listPhase, type ListPhase } from "@/lib/resource-state";
import {
  sharingConversationOptions,
  sharingInboxOptions,
} from "@/queries/messaging/sharing/options";
import { Globe, Inbox } from "lucide-react";

export function SharingSettings({ organizationId }: { organizationId: string }) {
  const conversations = useQuery(sharingConversationOptions(organizationId));
  const inbox = useQuery(sharingInboxOptions(organizationId));
  const { value: selected, open, close, restoreFocus } = useStateDialog<string>();
  const blocked = isAccessFailure(conversations.error) || isAccessFailure(inbox.error);
  if (blocked && selected !== undefined) close();
  const selectedConversation = conversations.data?.find((row) => row.id === selected);
  const retry = () => {
    void conversations.refetch();
    void inbox.refetch();
  };
  if (blocked)
    return (
      <CollaborationPanel>
        <ErrorState
          title="Couldn’t load collaboration"
          description="You no longer have access to collaboration settings."
        />
      </CollaborationPanel>
    );
  return (
    <CollaborationPanel>
      <ConnectionSettings organizationId={organizationId} />
      <SharingRequestsCard
        phase={listPhase({ items: inbox.data, loading: inbox.isPending, error: inbox.error })}
        onRetry={retry}
      />
      <SharedConversationsCard
        phase={listPhase({
          items: conversations.data,
          loading: conversations.isPending,
          error: conversations.error,
        })}
        onRetry={retry}
        onManage={open}
      />
      {selected && (
        <SharingManager
          organizationId={organizationId}
          conversationId={selected}
          name={selectedConversation && sharedConversationName(selectedConversation)}
          onClose={close}
          onRestoreFocus={restoreFocus}
        />
      )}
    </CollaborationPanel>
  );
}

function CollaborationPanel({ children }: { children: ReactNode }) {
  return (
    <SettingsPanel
      title="External collaboration"
      description="Connect partner organizations, then choose which channels to share."
    >
      {children}
    </SettingsPanel>
  );
}

function SharingRequestsCard({
  phase,
  onRetry,
}: {
  phase: ListPhase<SharingRequest>;
  onRetry: () => void;
}) {
  return (
    <SettingsCard title="Requests">
      <ListBody
        phase={phase}
        loading={
          <div role="status" aria-label="Loading requests">
            <ContentNotice
              variant="compact"
              icon={Inbox}
              title="Loading requests"
              description="Invitations from other organizations to share a conversation appear here."
            />
          </div>
        }
        error={<ErrorState variant="compact" title="Couldn’t load requests" onRetry={onRetry} />}
        empty={
          <ContentNotice
            variant="compact"
            icon={Inbox}
            title="No pending requests"
            description="Invitations from other organizations to share a conversation appear here."
          />
        }
        stale={<StaleNotice title="This information may be out of date." onRetry={onRetry} />}
      >
        {(requests) =>
          requests.map((invite) => (
            <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3">
              <SharingRequestContent
                title={
                  <>
                    {invite.name ?? "Conversation"} · {invite.email}
                  </>
                }
                action={
                  <Button asChild variant="outline">
                    <Link to="/accept-sharing/$invitationId" params={{ invitationId: invite.id }}>
                      Review
                    </Link>
                  </Button>
                }
              />
            </div>
          ))
        }
      </ListBody>
    </SettingsCard>
  );
}

function SharedConversationsCard({
  phase,
  onRetry,
  onManage,
}: {
  phase: ListPhase<SharedConversation>;
  onRetry: () => void;
  onManage: (conversationId: string) => void;
}) {
  return (
    <SettingsCard title="Shared conversations">
      <ListBody
        phase={phase}
        loading={
          <div role="status" aria-label="Loading shared conversations">
            <ContentNotice
              variant="compact"
              icon={Globe}
              title="Loading conversations"
              description="Conversations shared with other organizations appear here."
            />
          </div>
        }
        error={
          <ErrorState
            variant="compact"
            title="Couldn’t load shared conversations"
            onRetry={onRetry}
          />
        }
        empty={
          <ContentNotice
            variant="compact"
            icon={Globe}
            title="No conversations to manage"
            description="Conversations shared with other organizations appear here."
          />
        }
        stale={<StaleNotice title="This information may be out of date." onRetry={onRetry} />}
      >
        {(conversations) => (
          <ul aria-label="Shared conversations" className="divide-y">
            {conversations.map((conversation) => (
              <li
                key={conversation.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2"
              >
                <SharedConversationTitle
                  icon={
                    conversation.kind === "channel" ? (
                      <Globe aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <ConversationKindIcon
                        kind={conversation.kind}
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    )
                  }
                  title={sharedConversationTitle(conversation)}
                  details={sharedConversationDetails(conversation)}
                  status={
                    conversation.status && <Tag>{sharedStatusLabels[conversation.status]}</Tag>
                  }
                />
                <Button variant="ghost" onClick={() => onManage(conversation.id)}>
                  Manage
                </Button>
              </li>
            ))}
          </ul>
        )}
      </ListBody>
    </SettingsCard>
  );
}

function SharingRequestContent({ title, action }: { title: ReactNode; action?: ReactNode }) {
  return (
    <>
      <p className="text-sm wrap-anywhere">{title}</p>
      {action}
    </>
  );
}

const sharedStatusLabels: Record<SharedConversationStatus, string> = {
  connected: "Connected",
  "needs-approval": "Needs approval",
  invited: "Invited",
};

function sharedConversationName(conversation: SharedConversation) {
  if (conversation.displayName) return conversation.displayName;
  if (conversation.accessible)
    return conversation.kind === "dm" ? "Direct message" : "Group conversation";
}

function sharedConversationTitle(conversation: SharedConversation) {
  return (
    sharedConversationName(conversation) ?? (
      <span className="text-muted-foreground">A conversation you can’t open</span>
    )
  );
}

function sharedConversationDetails(conversation: SharedConversation) {
  const { partnerOrganizationName, partnerOrganizationCount, participantCount } = conversation;
  const parts: string[] = [];
  if (partnerOrganizationName)
    parts.push(
      partnerOrganizationCount > 1
        ? `${partnerOrganizationName} and ${partnerOrganizationCount - 1} more`
        : partnerOrganizationName,
    );
  if (participantCount !== null)
    parts.push(`${participantCount} ${participantCount === 1 ? "member" : "members"}`);
  return parts.join(" · ");
}

function SharedConversationTitle({
  icon,
  title,
  details,
  status,
}: {
  icon: ReactNode;
  title: ReactNode;
  details?: ReactNode;
  status?: ReactNode;
}) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
      {icon}
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <span className="wrap-anywhere">{title}</span>
          {status}
        </span>
        {details && <span className="block truncate text-xs text-muted-foreground">{details}</span>}
      </span>
    </span>
  );
}
