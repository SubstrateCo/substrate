import { humanMembers } from "@substrate/contracts/messaging/conversations";
import {
  canLeave,
  canManageOwnAgents,
  canRemovePerson,
} from "@substrate/contracts/messaging/permissions";

import { useState } from "react";
import { View } from "react-native";

import { PanelSheet, SheetSection } from "../shared/panel-sheet";
import { AddMembersForm } from "./add-members-form";
import { AgentAppearanceSheet } from "./agent-appearance-sheet";
import { AgentsSection } from "./agents-section";
import {
  ConversationManagementPanel,
  leavePanel,
  type ManagementPanel,
} from "./conversation-management-panels";
import { MembersSection } from "./members-section";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { ownerCandidates } from "@/features/messaging/conversations/conversation-access";
import { conversationLabel } from "@/features/messaging/conversations/conversation-rules";
import { recipientEmails } from "@/features/messaging/conversations/recipients";
import { useConversationManagement } from "@/features/messaging/queries/conversations/use-conversation-management";
import {
  useOwnAgents,
  useConversationMembers,
  useWorkspacePeople,
} from "@/features/messaging/queries/conversations/use-conversations";
import type { Conversation, ConversationMember } from "@/features/messaging/types";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { MutationError } from "@/features/records/ui/states";

type Panel =
  | ManagementPanel
  | { kind: "add" }
  | { kind: "remove"; member: ConversationMember }
  | { kind: "appearance"; agentId: string };

export function ConversationDetailsSheet({
  organizationId,
  conversation,
  viewerId,
  onProfile,
  onClose,
}: {
  organizationId: string;
  conversation: Conversation;
  viewerId: string;
  onProfile: (actorId: string) => void;
  onClose: () => void;
}) {
  const [panel, setPanel] = useState<Panel>();
  const manage = useConversationManagement(organizationId, conversation.id);
  const people = useWorkspacePeople(organizationId);
  const agents = useOwnAgents(organizationId);
  const name = conversationLabel(conversation);
  const leaving = canLeave(conversation);
  // A channel's people load with the sheet; the list carries only its agents.
  const members = useConversationMembers(organizationId, conversation) ?? conversation.members;
  const withMembers = { ...conversation, members };
  const transferCandidates = ownerCandidates(withMembers);
  const memberIds = new Set(humanMembers(members).map((person) => person.userId));
  const kindNoun = conversation.kind === "channel" ? "channel" : "group";
  let busyAgent: string | undefined;
  if (manage.addAgent.isPending) busyAgent = manage.addAgent.variables;
  else if (manage.removeAgent.isPending)
    busyAgent =
      conversation.members.find((member) => member.actorId === manage.removeAgent.variables)
        ?.agentId ?? undefined;

  return (
    <PanelSheet title={name} onClose={onClose}>
      <MembersSection
        conversation={conversation}
        members={members}
        viewerId={viewerId}
        canRemove={(member) => canRemovePerson(conversation, viewerId, member)}
        onRemove={(member) => setPanel({ kind: "remove", member })}
        onProfile={(member) => onProfile(member.actorId)}
      />
      {conversation.canManage ? (
        <Button variant="outline" onPress={() => setPanel({ kind: "add" })}>
          <Text>Add people</Text>
        </Button>
      ) : null}
      {canManageOwnAgents(conversation) ? (
        <AgentsSection
          agents={agents.data}
          members={conversation.members}
          loading={agents.isPending}
          loadError={agents.error}
          error={manage.addAgent.error ?? manage.removeAgent.error}
          busyId={busyAgent}
          onAdd={(agentId) => manage.addAgent.mutate(agentId)}
          onRemove={(actorId) => manage.removeAgent.mutate(actorId)}
          onAppearance={(agentId) => setPanel({ kind: "appearance", agentId })}
        />
      ) : null}
      {conversation.canShare || leaving || conversation.canManage ? (
        <SheetSection title="Manage">
          <View className="gap-2">
            {conversation.canShare ? (
              <Button variant="outline" onPress={() => setPanel({ kind: "sharing" })}>
                <Text>External collaboration</Text>
              </Button>
            ) : null}
            {conversation.canManage && transferCandidates.length ? (
              <Button
                variant="outline"
                onPress={() => setPanel({ kind: "pick-owner", purpose: "transfer" })}
              >
                <Text>Change owner</Text>
              </Button>
            ) : null}
            <MutationError error={manage.transfer.error} />
            {leaving ? (
              <Button
                variant="outline"
                onPress={() => setPanel(leavePanel(conversation, members, viewerId))}
              >
                <Text className="text-destructive">{`Leave ${kindNoun}`}</Text>
              </Button>
            ) : null}
            {conversation.canManage ? (
              <Button variant="outline" onPress={() => setPanel({ kind: "delete" })}>
                <Text className="text-destructive">{`Delete ${kindNoun}`}</Text>
              </Button>
            ) : null}
          </View>
        </SheetSection>
      ) : null}

      {panel?.kind === "add" ? (
        <AddMembersForm
          name={name}
          channel={conversation.kind === "channel"}
          people={(people.data ?? []).filter((person) => !memberIds.has(person.id))}
          pending={manage.addMembers.isPending}
          error={manage.addMembers.error}
          onClose={() => setPanel(undefined)}
          onSubmit={(recipients, shareHistory) =>
            manage.addMembers.mutate(
              { emails: recipientEmails(recipients), shareHistory },
              { onSuccess: () => setPanel(undefined) },
            )
          }
        />
      ) : null}
      {panel?.kind === "appearance" ? (
        <AgentAppearanceSheet
          organizationId={organizationId}
          agentId={panel.agentId}
          onClose={() => setPanel(undefined)}
        />
      ) : null}
      {panel?.kind === "remove" ? (
        <ConfirmSheet
          title={`Remove ${panel.member.name}?`}
          description={
            conversation.kind === "channel" && !conversation.private
              ? "This ends their membership. This channel is public: they can still read its history, post, and rejoin."
              : "They and their agents lose access through this organization. Their past messages and linked work remain."
          }
          confirmLabel="Remove member"
          destructive
          pending={manage.removeMember.isPending}
          error={manage.removeMember.error}
          onCancel={() => setPanel(undefined)}
          onConfirm={() =>
            manage.removeMember.mutate(panel.member.actorId, {
              onSuccess: () => setPanel(undefined),
            })
          }
        />
      ) : null}
      {panel &&
      (panel.kind === "sharing" ||
        panel.kind === "pick-owner" ||
        panel.kind === "transfer" ||
        panel.kind === "leave" ||
        panel.kind === "delete") ? (
        <ConversationManagementPanel
          organizationId={organizationId}
          conversation={conversation}
          viewerId={viewerId}
          panel={panel}
          onPanel={setPanel}
          onClose={() => setPanel(undefined)}
          onRemoved={onClose}
        />
      ) : null}
    </PanelSheet>
  );
}
