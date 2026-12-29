import { canManageOwnAgents, canRemoveMember } from "@substrate/contracts/messaging/permissions";

import { useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { ConversationActions } from "../actions/conversation-actions";
import { ownedConversationAgent } from "../conversation-agent";
import {
  ConversationSource,
  DiscussionOrigin,
  DiscussionSubjectIcon,
  DiscussionSubjectLink,
} from "../conversation-source";
import { AddMembersDialog, RemoveMemberDialog } from "../members/add-members-dialog";
import {
  ConversationHeader,
  ConversationPeopleSheets,
  MembersButton,
  type HeaderMember,
} from "./conversation-header";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { ConversationLinksSheet } from "@/components/links/conversation-links";
import { ChannelMeetingAction } from "@/components/meetings/conversation/channel-meeting-action";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import type { Conversation } from "@/lib/messaging/conversations";
import { agentLink, assistantLink, type MessageSource } from "@/lib/navigation/record-links";
import { Globe, Link2, Settings, UserPlus, Users } from "lucide-react";

export function ConversationPaneHeader({
  conversation,
  title,
  source,
  onMessage,
}: {
  conversation: Conversation;
  title: string;
  source?: MessageSource;
  onMessage: (id: string) => void;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const navigate = useNavigate();
  const wide = useMinWidth("md");
  const [panel, setPanel] = useState<"members" | "organizations" | "links">();
  const dialog = useStateDialog<
    { kind: "addMembers" } | { kind: "removeMember"; member: HeaderMember }
  >();
  const addingMembers = dialog.value?.kind === "addMembers";
  const { subject, members, organizations, kind } = conversation;
  const canAddAgents = canManageOwnAgents(conversation);
  const onInvite =
    conversation.canManage || canAddAgents
      ? (trigger?: HTMLElement | null) => {
          setPanel(undefined);
          dialog.open({ kind: "addMembers" }, trigger);
        }
      : undefined;
  const memberRemoval = (member: HeaderMember) =>
    canRemoveMember(conversation, userId, member)
      ? {
          label: `Remove ${member.name}`,
          onRemove: () => dialog.open({ kind: "removeMember", member }),
        }
      : undefined;
  const channel =
    kind === "channel"
      ? { organizationId, conversationId: conversation.id, count: conversation.memberCount }
      : undefined;

  let heading;
  if (subject) {
    const agents = members.filter((member) => member.type === "agent");
    heading = (
      <>
        <PageHeader
          variant="pane"
          title={<DiscussionSubjectLink subject={subject} />}
          icon={<DiscussionSubjectIcon subject={subject} />}
          actions={
            <>
              {agents.length > 0 && (
                <MembersButton
                  members={agents}
                  organizations={organizations}
                  memberRemoval={memberRemoval}
                />
              )}
              {canAddAgents && (
                <IconAction
                  label="Add people and agents"
                  onClick={(event) =>
                    addingMembers ? dialog.close() : onInvite?.(event.currentTarget)
                  }
                  aria-expanded={addingMembers}
                >
                  <UserPlus />
                </IconAction>
              )}
            </>
          }
        />
        <DiscussionOrigin subject={subject} />
      </>
    );
  } else {
    const count = channel?.count ?? members.length;
    const direct = kind === "dm" || kind === "agent_dm";
    const agent = ownedConversationAgent(conversation, userId);
    const closePanel = (open: boolean) => !open && setPanel(undefined);
    // Below md, secondary people controls move into the More menu so the name has room.
    const menuItems = (
      <>
        {!wide && count > 0 && !direct && (
          <DropdownMenuItem onSelect={() => setPanel("members")}>
            <Users />
            Members{" "}
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">{count}</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => setPanel("links")}>
          <Link2 />
          Shared links
        </DropdownMenuItem>
        {!wide && organizations.length > 1 && (
          <DropdownMenuItem onSelect={() => setPanel("organizations")}>
            <Globe />
            Organizations
          </DropdownMenuItem>
        )}
      </>
    );
    heading = (
      <>
        <ConversationHeader
          title={title}
          viewerId={userId}
          visibility={conversation}
          channel={channel}
          members={members}
          organizations={organizations}
          memberRemoval={memberRemoval}
          onInvite={onInvite}
          actions={
            <>
              {conversation.joined && ["channel", "dm", "group"].includes(kind) && (
                <ChannelMeetingAction organizationId={organizationId} conversation={conversation} />
              )}
              {agent?.agentId && (
                <IconAction
                  label="Agent settings"
                  touchTarget="coarse-square"
                  onClick={() =>
                    void navigate(
                      (agent.provider ? assistantLink : agentLink)(organizationId, agent.agentId!, {
                        settings: "overview",
                      }),
                    )
                  }
                >
                  <Settings />
                </IconAction>
              )}
              <ConversationActions
                conversation={conversation}
                onRemoved={() =>
                  navigate({ to: "/messages", search: { workspaceId: organizationId } })
                }
                leading={menuItems}
              />
            </>
          }
        />
        {source && <ConversationSource source={source} />}
        <ConversationPeopleSheets
          channel={channel}
          members={members}
          organizations={organizations}
          memberRemoval={memberRemoval}
          onInvite={onInvite}
          panel={panel}
          onOpenChange={closePanel}
        />
        <ConversationLinksSheet
          conversationId={conversation.id}
          onMessage={onMessage}
          open={panel === "links"}
          onOpenChange={closePanel}
        />
      </>
    );
  }

  return (
    <>
      {heading}
      {addingMembers && (
        <AddMembersDialog
          conversation={conversation}
          onClose={dialog.close}
          onRestoreFocus={dialog.restoreFocus}
        />
      )}
      {dialog.value?.kind === "removeMember" && (
        <RemoveMemberDialog
          conversationId={conversation.id}
          member={dialog.value.member}
          publicChannel={kind === "channel" && !conversation.private}
          onClose={dialog.close}
        />
      )}
    </>
  );
}
