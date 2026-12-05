import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { isAccessFailure } from "@/api/access-failure";
import {
  ConnectionConfirmDialog,
  ConnectOrganizationDialog,
  type ConnectionConfirmation,
} from "@/components/connections/connection-dialogs";
import { ConnectionTable } from "@/components/connections/connection-table";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SettingsPanel } from "@/components/layout/settings-page";
import { CollaborationInvitationTable } from "@/components/messaging/sharing/collaboration-invitation-table";
import { SharedConversationTable } from "@/components/messaging/sharing/shared-conversation-table";
import { SharingManager } from "@/components/messaging/sharing/sharing-manager";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  collaborationInvitations,
  isCollaborationTab,
  sharedConversationName,
  type CollaborationTab,
} from "@/lib/messaging/collaboration";
import { useConnectionAction } from "@/queries/connections/mutations";
import { connectionOptions } from "@/queries/connections/options";
import {
  sharingConversationOptions,
  sharingInboxOptions,
} from "@/queries/messaging/sharing/options";

export function SharingSettings({
  organizationId,
  tab,
  onTabChange,
}: {
  organizationId: string;
  tab: CollaborationTab;
  onTabChange: (tab: CollaborationTab) => void;
}) {
  const connections = useQuery(connectionOptions(organizationId));
  const conversations = useQuery(sharingConversationOptions(organizationId));
  const inbox = useQuery(sharingInboxOptions(organizationId));
  const action = useConnectionAction(organizationId);
  const manage = useStateDialog<string>();
  const invite = useStateDialog<boolean>();
  const confirm = useStateDialog<ConnectionConfirmation>();
  const blocked = [connections, conversations, inbox].some((query) => isAccessFailure(query.error));
  if (blocked && manage.value !== undefined) manage.close();
  if (blocked && invite.value) invite.close();
  if (blocked && confirm.value) confirm.close();
  if (blocked)
    return (
      <CollaborationPanel>
        <ErrorState
          title="Couldn’t load collaboration"
          description="You no longer have access to collaboration settings."
        />
      </CollaborationPanel>
    );
  const admin = !!connections.data?.admin;
  const selected = conversations.data?.find((row) => row.id === manage.value);
  const invitations = collaborationInvitations(
    connections.data?.invitations ?? [],
    inbox.data ?? [],
  );
  const invitationsLoading = connections.isPending || inbox.isPending;
  return (
    <CollaborationPanel
      actions={admin && <Button onClick={() => invite.open(true)}>Connect organization</Button>}
    >
      <Tabs
        value={tab}
        onValueChange={(value) => {
          if (isCollaborationTab(value)) onTabChange(value);
        }}
      >
        <div className="min-w-0 overflow-x-auto border-b pb-1">
          <TabsList variant="line" aria-label="External collaboration sections">
            <TabsTrigger value="connections">Connections</TabsTrigger>
            <TabsTrigger value="conversations">Shared conversations</TabsTrigger>
            <TabsTrigger value="invitations">
              Invitations
              {invitations.length > 0 && (
                <span className="text-muted-foreground tabular-nums">{invitations.length}</span>
              )}
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="connections">
          <TabPanel description="Connect organizations once, then share channels with them one at a time. A connection does not grant access to messages or records.">
            <ConnectionTable
              connections={connections.data?.connections ?? []}
              loading={connections.isPending}
              error={connections.error}
              onRetry={() => void connections.refetch()}
              canDisconnect={admin}
              pending={action.isPending}
              onDisconnect={(row) =>
                confirm.open({ kind: "disconnect", id: row.id, name: row.name })
              }
            />
          </TabPanel>
        </TabsContent>
        <TabsContent value="conversations">
          <TabPanel description="Conversations you share with partner organizations, or that partners share with you.">
            <SharedConversationTable
              conversations={conversations.data ?? []}
              loading={conversations.isPending}
              error={conversations.error}
              onRetry={() => void conversations.refetch()}
              onManage={(row) => manage.open(row.id)}
            />
          </TabPanel>
        </TabsContent>
        <TabsContent value="invitations">
          <TabPanel description="Connection requests and conversation invitations that are waiting for an answer.">
            <CollaborationInvitationTable
              invitations={invitations}
              loading={invitationsLoading}
              error={connections.error ?? inbox.error}
              onRetry={() => {
                void connections.refetch();
                void inbox.refetch();
              }}
              pending={action.isPending}
              onRevoke={(row) => confirm.open({ kind: "revoke", id: row.id, name: row.name })}
            />
          </TabPanel>
        </TabsContent>
      </Tabs>
      {manage.value && (
        <SharingManager
          organizationId={organizationId}
          conversationId={manage.value}
          name={selected && sharedConversationName(selected)}
          onClose={manage.close}
          onRestoreFocus={manage.restoreFocus}
        />
      )}
      {invite.value && (
        <ConnectOrganizationDialog
          pending={action.isPending}
          error={action.error}
          onClose={invite.close}
          onRestoreFocus={invite.restoreFocus}
          onInvite={(email) =>
            action.mutate({ kind: "invite", email }, { onSuccess: invite.close })
          }
        />
      )}
      {confirm.value && (
        <ConnectionConfirmDialog
          confirmation={confirm.value}
          pending={action.isPending}
          error={action.error}
          onClose={confirm.close}
          onRestoreFocus={confirm.restoreFocus}
          onConfirm={() =>
            action.mutate(
              { kind: confirm.value!.kind, id: confirm.value!.id },
              { onSuccess: confirm.close },
            )
          }
        />
      )}
    </CollaborationPanel>
  );
}

function CollaborationPanel({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <SettingsPanel
      title="External collaboration"
      description="Connect partner organizations, then choose which channels to share."
      actions={actions}
    >
      {children}
    </SettingsPanel>
  );
}

function TabPanel({ description, children }: { description: string; children: ReactNode }) {
  return (
    <div className="space-y-3 pt-4">
      <p className="text-sm text-muted-foreground">{description}</p>
      {children}
    </div>
  );
}
