import { useQuery } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import {
  ConnectionConfirmDialog,
  ConnectOrganizationDialog,
  type ConnectionConfirmation,
} from "@/components/connections/connection-dialogs";
import { ConnectionTable } from "@/components/connections/connection-table";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PageTabBar } from "@/components/layout/page-layout";
import { SettingsPanel } from "@/components/layout/settings";
import { SharingManager } from "@/components/messaging/sharing/sharing-manager";
import {
  CollaborationInvitationTable,
  SharedConversationTable,
} from "@/components/messaging/sharing/sharing-tables";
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
import { sharingConversationOptions } from "@/queries/messaging/sharing/options";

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
  const action = useConnectionAction(organizationId);
  const dialog = useStateDialog<
    | { kind: "manage"; id: string }
    | { kind: "invite" }
    | { kind: "confirm"; confirmation: ConnectionConfirmation }
  >();
  const blocked = [connections, conversations].some((q) => isAccessFailure(q.error));
  if (blocked && dialog.value) dialog.close();
  const admin = !!connections.data?.admin;
  const invitations = collaborationInvitations(connections.data?.invitations ?? []);

  return (
    <SettingsPanel
      title="External collaboration"
      description="Connect a partner organization once. Then share any channel with it."
      actions={
        !blocked &&
        admin && (
          <Button onClick={() => dialog.open({ kind: "invite" })}>Connect organization</Button>
        )
      }
    >
      {blocked ? (
        <ErrorState
          title="Couldn’t load collaboration"
          description="You no longer have access to collaboration settings."
        />
      ) : (
        <>
          <Tabs
            variant="line"
            value={tab}
            onValueChange={(value) => {
              if (isCollaborationTab(value)) onTabChange(value);
            }}
          >
            <PageTabBar variant="inline">
              <TabsList aria-label="External collaboration sections">
                <TabsTrigger value="connections">Connections</TabsTrigger>
                <TabsTrigger value="conversations">Shared channels</TabsTrigger>
                <TabsTrigger value="invitations">
                  Invitations
                  {invitations.length > 0 && (
                    <span className="text-muted-foreground tabular-nums">{invitations.length}</span>
                  )}
                </TabsTrigger>
              </TabsList>
            </PageTabBar>
            <TabsContent value="connections">
              <div className="space-y-3 pt-4">
                <p className="text-sm text-muted-foreground">
                  To share a channel with a connected organization, open the channel’s menu.
                </p>
                <ConnectionTable
                  connections={connections.data?.connections ?? []}
                  loading={connections.isPending}
                  error={connections.error}
                  onRetry={() => void connections.refetch()}
                  canDisconnect={admin}
                  pending={action.isPending}
                  onDisconnect={(row) =>
                    dialog.open({
                      kind: "confirm",
                      confirmation: { kind: "disconnect", id: row.id, name: row.name },
                    })
                  }
                />
              </div>
            </TabsContent>
            <TabsContent value="conversations">
              <div className="pt-4">
                <SharedConversationTable
                  conversations={conversations.data ?? []}
                  loading={conversations.isPending}
                  error={conversations.error}
                  onRetry={() => void conversations.refetch()}
                  onManage={(row) => dialog.open({ kind: "manage", id: row.id })}
                />
              </div>
            </TabsContent>
            <TabsContent value="invitations">
              <div className="pt-4">
                <CollaborationInvitationTable
                  invitations={invitations}
                  loading={connections.isPending}
                  error={connections.error}
                  onRetry={() => void connections.refetch()}
                  pending={action.isPending}
                  onRevoke={(row) =>
                    dialog.open({
                      kind: "confirm",
                      confirmation: { kind: "revoke", id: row.id, name: row.name },
                    })
                  }
                />
              </div>
            </TabsContent>
          </Tabs>
          {dialog.value?.kind === "manage" &&
            (() => {
              const manageId = dialog.value.id;
              const selected = conversations.data?.find((row) => row.id === manageId);
              return (
                <SharingManager
                  organizationId={organizationId}
                  conversationId={manageId}
                  name={selected && sharedConversationName(selected)}
                  onClose={dialog.close}
                  onRestoreFocus={dialog.restoreFocus}
                />
              );
            })()}
          {dialog.value?.kind === "invite" && (
            <ConnectOrganizationDialog
              pending={action.isPending}
              error={action.error}
              onClose={dialog.close}
              onRestoreFocus={dialog.restoreFocus}
              onInvite={(email) =>
                action.mutate({ kind: "invite", email }, { onSuccess: dialog.close })
              }
            />
          )}
          {dialog.value?.kind === "confirm" && (
            <ConnectionConfirmDialog
              confirmation={dialog.value.confirmation}
              pending={action.isPending}
              error={action.error}
              onClose={dialog.close}
              onRestoreFocus={dialog.restoreFocus}
              onConfirm={() => {
                if (dialog.value?.kind !== "confirm") return;
                const { kind, id } = dialog.value.confirmation;
                action.mutate({ kind, id }, { onSuccess: dialog.close });
              }}
            />
          )}
        </>
      )}
    </SettingsPanel>
  );
}
