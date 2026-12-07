import type { AttentionSummary } from "@substrate/contracts/attention";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { View } from "react-native";

import { MenuItem } from "./menu-item";
import { WorkspaceTile } from "@/components/organizations/workspace-tile";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/count-badge";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import type { useActivateWorkspace } from "@/features/organizations/use-workspace-selection";
import { useOrganizations } from "@/features/organizations/use-workspace-selection";
import { ErrorState } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import { Check, ChevronDown, Settings } from "lucide-react-native";

function badgeCount(count: number) {
  return count > 99 ? "99+" : String(count);
}

/**
 * The workspace switcher's trigger, as the web `OrganizationSwitcher` on phones: the current
 * workspace's logo and name, with a dot when another workspace has unread activity.
 */
export function WorkspaceSwitcherButton({
  organizationId,
  name,
  attention,
  pending,
  onPress,
}: {
  organizationId: string;
  name: string;
  attention: AttentionSummary["organizations"];
  pending: boolean;
  onPress: () => void;
}) {
  const organizations = useOrganizations();
  const logo = organizations.data?.find((item) => item.id === organizationId)?.logo;
  const otherAttention = attention.some(
    (row) => row.organizationId !== organizationId && row.count > 0,
  );
  return (
    <Button
      variant="outline"
      size="selection"
      className="w-full min-w-0 justify-start"
      disabled={pending}
      accessibilityState={{ busy: pending }}
      accessibilityLabel={`Switch workspace, current: ${name}${otherAttention ? ", unread activity in other workspaces" : ""}`}
      onPress={() => {
        haptic("selection");
        onPress();
      }}
      testID="workspace-menu"
    >
      <WorkspaceTile name={name} logo={logo} opening={pending} size="sm" />
      <Text className="min-w-0 flex-1 text-left" numberOfLines={1}>
        {name}
      </Text>
      <Icon as={ChevronDown} />
      {otherAttention ? (
        <View className="absolute right-2 top-2 size-2 rounded-full border-2 border-surface bg-primary" />
      ) : null}
    </Button>
  );
}

/**
 * The switcher's list: every workspace with its logo and attention count, a check on the current
 * one, and "Manage workspaces".
 */
export function WorkspacesPage({
  organizationId,
  attention,
  switchWorkspace,
  onChosen,
  onManage,
}: {
  organizationId: string;
  attention: AttentionSummary["organizations"];
  switchWorkspace: ReturnType<typeof useActivateWorkspace>;
  /** Closes the sheet once a workspace is chosen. */
  onChosen: () => void;
  onManage: () => void;
}) {
  const organizations = useOrganizations();
  return (
    <>
      <View className="px-2">
        {organizations.isPending
          ? [0, 1].map((index) => (
              <View
                key={index}
                className="min-h-11 flex-row items-center gap-3 p-2"
                accessibilityLabel="Loading workspaces"
              >
                <WorkspaceTile />
                <Skeleton className="h-3.5 w-32" />
              </View>
            ))
          : null}
        {organizations.error ? (
          <ErrorState
            compact
            error={organizations.error}
            noun="workspaces"
            onRetry={() => void organizations.refetch()}
          />
        ) : null}
        {(organizations.data ?? []).map((organization) => {
          const isCurrent = organization.id === organizationId;
          const count = attention.find((row) => row.organizationId === organization.id)?.count ?? 0;
          return (
            <MenuItem
              key={organization.id}
              variant="workspace"
              disabled={isCurrent || switchWorkspace.isPending}
              accessibilityLabel={`${organization.name}${isCurrent ? " (current)" : ""}${count > 0 ? `, ${count} unread ${count === 1 ? "item" : "items"}` : ""}`}
              accessibilityState={{ selected: isCurrent, disabled: isCurrent }}
              onPress={() => {
                const feedback = captureToast();
                haptic("selection");
                onChosen();
                switchWorkspace.mutate(organization.id, {
                  onError: (error) =>
                    feedback.error(
                      actionErrorMessage(
                        error,
                        "We couldn’t switch workspaces. Your current workspace is still open. Try again.",
                      ),
                    ),
                });
              }}
            >
              <WorkspaceTile name={organization.name} logo={organization.logo} />
              <Text className="min-w-0 flex-1" numberOfLines={1}>
                {organization.name}
              </Text>
              {count > 0 ? <CountBadge label={badgeCount(count)} /> : null}
              {isCurrent ? <Icon as={Check} /> : null}
            </MenuItem>
          );
        })}
      </View>
      <View className="mx-4 my-1 h-px bg-border" />
      <View className="px-2 pb-2">
        <MenuItem variant="workspace" onPress={onManage}>
          <Icon as={Settings} />
          <Text>Manage workspaces</Text>
        </MenuItem>
      </View>
    </>
  );
}
