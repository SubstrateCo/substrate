import type { LinkProps } from "@tanstack/react-router";

import type { KeyboardEvent, ReactNode } from "react";

import { sidebarId } from "./conversation-sidebar-focus";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageSidebarGroupTitle,
} from "@/components/layout/page-layout";
import {
  ConversationSection,
  type ConversationSectionActions,
} from "@/components/messaging/conversations/sidebar/conversation-section";
import { ConversationSidebarItem } from "@/components/messaging/conversations/sidebar/conversation-sidebar-item";
import type { Conversation } from "@/lib/messaging/conversations";
import type { ResourceStatus } from "@/lib/resource-state";

function moveBetweenConversations(event: KeyboardEvent<HTMLDivElement>) {
  const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  const current = event.target;
  if (!move || !(current instanceof HTMLElement) || !current.matches("[data-conversation-item]")) {
    return;
  }
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-conversation-item]")];
  const index = items.indexOf(current) + move;
  if (index < 0 || index >= items.length) return;
  event.preventDefault();
  items[index].focus();
}

export function ConversationSidebar({
  conversations,
  recentConversations,
  viewerId,
  state,
  selectedId,
  onSelect,
  conversationLink,
  renderSectionActions,
  loading = false,
  invitations,
}: {
  conversations: Conversation[];
  recentConversations: Conversation[];
  viewerId: string;
  state: ResourceStatus;
  selectedId?: string;
  onSelect: (id: string) => void;
  conversationLink: (id: string) => LinkProps;
  renderSectionActions: ConversationSectionActions;
  loading?: boolean;
  invitations?: ReactNode;
}) {
  const showList = state !== "unavailable" && state !== "error";
  return (
    <PageSidebar id={sidebarId} aria-label="Conversations" aria-busy={loading}>
      <PageSidebarHeader title="Messages" />
      {showList && (
        <PageSidebarContent onKeyDown={moveBetweenConversations}>
          {recentConversations.length > 0 && (
            <section aria-label="Recent conversations" className="md:hidden">
              <PageSidebarGroupTitle>Recent conversations</PageSidebarGroupTitle>
              <div className="flex flex-col gap-0.5">
                {recentConversations.map((conversation) => (
                  <ConversationSidebarItem
                    key={conversation.id}
                    conversation={conversation}
                    viewerId={viewerId}
                    selected={selectedId === conversation.id}
                    onSelect={() => onSelect(conversation.id)}
                    link={conversationLink(conversation.id)}
                  />
                ))}
              </div>
            </section>
          )}
          {invitations}
          {(["channel", "partner", "dm"] as const).map((section) => (
            <ConversationSection
              key={section}
              section={section}
              conversations={conversations}
              viewerId={viewerId}
              selectedId={selectedId}
              loading={loading}
              onSelect={onSelect}
              conversationLink={conversationLink}
              renderSectionActions={renderSectionActions}
            />
          ))}
        </PageSidebarContent>
      )}
    </PageSidebar>
  );
}
