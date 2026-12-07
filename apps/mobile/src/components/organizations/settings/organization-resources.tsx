import {
  managedResourceActions,
  resourceActionLabels,
  type ManagedResource,
  type ResourceAction,
} from "@substrate/contracts/organizations/resources";
import { recordTypes } from "@substrate/contracts/records";

import { useState } from "react";
import { View } from "react-native";

import { ManagedConversationsSheet } from "@/components/messaging/conversation-list/managed-conversations-sheet";
import { ConfirmDialog } from "@/components/settings/confirm-dialog";
import { SettingsPage } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SettingsRow, SettingsSection } from "@/components/ui/settings-list";
import { Text } from "@/components/ui/text";
import {
  useManageResource,
  useManagedResources,
} from "@/features/organizations/use-managed-resources";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspace } from "@/features/workspace/context";
import { captureToast } from "@/lib/toast";
import { Archive, ArchiveRestore, Blocks, MessagesSquare, Trash2 } from "lucide-react-native";

const actionIcons = { archive: Archive, restore: ArchiveRestore, delete: Trash2 };

function actionDescription(action: ResourceAction, target: ManagedResource) {
  if (action === "delete")
    return "This removes the resource and its contained records from the workspace. Linked records keep their own access. You are not added as a member.";
  if (action === "archive" && target.type === "project")
    return "The project and its tasks become read-only. Members keep their access. This does not give you access to its content.";
  if (action === "archive")
    return "The resource moves to the archive. This does not give you access to its content.";
  return "The resource becomes active again. Existing access stays unchanged.";
}

/**
 * Workspace resources and conversations to clean up, as the web Resources settings: archive,
 * restore or delete without gaining access to their content.
 */
export function OrganizationResourcesSettings() {
  const workspace = useWorkspace();
  const list = useManagedResources(workspace);
  const manage = useManageResource(workspace);
  const [pending, setPending] = useState<{ resource: ManagedResource; action: ResourceAction }>();
  const [conversations, setConversations] = useState(false);
  let body;
  if (list.isPending) body = <LoadingRows rows={4} label="Loading resources" />;
  else if (list.error)
    body = <ErrorState error={list.error} noun="resources" onRetry={() => void list.refetch()} />;
  else if (!list.data.length)
    body = (
      <EmptyState
        icon={Blocks}
        title="No resources"
        description="Projects, CRM records, tables and interfaces appear here."
      />
    );
  else
    body = (
      <SettingsSection title="Resources">
        {list.data.map((row) => (
          <View key={row.entityId} className="flex-row items-center gap-2 py-2 pl-4 pr-2">
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-medium" numberOfLines={2}>
                {row.name}
              </Text>
              <Text className="text-sm text-muted-foreground">
                {recordTypes[row.type].label} · {row.archived ? "Archived" : "Active"}
              </Text>
            </View>
            {managedResourceActions(row).map((action) => (
              <Button
                key={action}
                variant="ghost"
                size="icon"
                className="size-10"
                accessibilityLabel={`${resourceActionLabels[action]} ${row.name}`}
                onPress={() => {
                  manage.reset();
                  setPending({ resource: row, action });
                }}
              >
                <Icon
                  as={actionIcons[action]}
                  className={
                    action === "delete" ? "size-4 text-destructive" : "size-4 text-muted-foreground"
                  }
                />
              </Button>
            ))}
          </View>
        ))}
      </SettingsSection>
    );
  return (
    <SettingsPage
      title="Resources"
      description="Archive or delete workspace resources. Managing a resource does not give you access to its content."
    >
      {body}
      <SettingsSection title="Conversations">
        <SettingsRow
          label="Manage conversations"
          icon={MessagesSquare}
          onPress={() => setConversations(true)}
        />
      </SettingsSection>
      {conversations ? (
        <ManagedConversationsSheet
          organizationId={workspace.organizationId}
          onClose={() => setConversations(false)}
        />
      ) : null}
      {pending ? (
        <ConfirmDialog
          title={`${resourceActionLabels[pending.action]} ${pending.resource.name}?`}
          description={actionDescription(pending.action, pending.resource)}
          confirmLabel={resourceActionLabels[pending.action]}
          destructive={pending.action === "delete"}
          pending={manage.isPending}
          error={manage.error}
          onClose={() => setPending(undefined)}
          onConfirm={() => {
            const feedback = captureToast();
            manage.mutate(pending, {
              onSuccess: () => {
                feedback.success("Resource updated");
                setPending(undefined);
              },
            });
          }}
        />
      ) : null}
    </SettingsPage>
  );
}
