import { appIds, isOptionalApp, type AppId, type OptionalAppId } from "@substrate/contracts/apps";
import {
  appDisableCopy,
  orderedAppCatalog,
  type AppAgentSupport,
} from "@substrate/contracts/apps/catalog";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useState } from "react";
import { View } from "react-native";

import { ConfirmDialog } from "@/components/settings/confirm-dialog";
import { SettingsPage } from "@/components/settings/settings-page";
import { Icon } from "@/components/ui/icon";
import { SettingsSection } from "@/components/ui/settings-list";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { appIcons } from "@/components/workspace/app-icons";
import { useOrganizationAdmin } from "@/features/organizations/use-organization-admin";
import { useUpdateOrganizationApps } from "@/features/organizations/use-organization-apps";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import { appLabel, contactsApp, workspaceApps } from "@/features/workspace/apps";
import { useWorkspace } from "@/features/workspace/context";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import { captureToast } from "@/lib/toast";
import { Blocks, Sparkles } from "lucide-react-native";

function routeFor(app: AppId) {
  if (app === contactsApp.id) return contactsApp.route;
  return workspaceApps.find((item) => item.id === app)?.route ?? "messages";
}

function Tag({ label }: { label: string }) {
  return (
    <View className="rounded-md border border-border px-1.5 py-0.5">
      <Text className="text-xs font-medium text-muted-foreground" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Which agent tools come with an app: MCP tools and a skill, named for screen readers. */
function AgentSupport({ app, support }: { app: string; support: AppAgentSupport }) {
  if (!support.mcp && !support.skill) return null;
  return (
    <View className="flex-row flex-wrap gap-x-3 gap-y-1">
      {support.mcp ? (
        <View
          accessible
          accessibilityLabel={`MCP enabled. Agents can read and change ${app} through MCP tools.`}
          className="flex-row items-center gap-1"
        >
          <Icon as={Blocks} className="size-3.5 text-muted-foreground" />
          <Text className="text-xs text-muted-foreground">MCP enabled</Text>
        </View>
      ) : null}
      {support.skill ? (
        <View
          accessible
          accessibilityLabel={`Skill included. Agents get the ${support.skill} skill, a guide to working in ${app}.`}
          className="flex-row items-center gap-1"
        >
          <Icon as={Sparkles} className="size-3.5 text-muted-foreground" />
          <Text className="text-xs text-muted-foreground">Skill included</Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * Workspace apps, as the web `OrganizationApps`: owners and admins turn optional apps on and off
 * for everyone; disabling asks first and says what stays. Members see each app's state.
 */
export function OrganizationAppsSettings() {
  const workspace = useWorkspace();
  const apps = useWorkspaceApps(workspace);
  const admin = useOrganizationAdmin(workspace.organizationId);
  const update = useUpdateOrganizationApps(workspace);
  const [disabling, setDisabling] = useState<OptionalAppId | null>(null);
  const data = apps.query.data;
  const change = (app: AppId, enabled: boolean) => {
    if (!data || !admin.allowed) return;
    const feedback = captureToast();
    const next = appIds.filter((item) =>
      item === app ? enabled : data.enabledApps.includes(item),
    );
    update.mutate(next, {
      onSuccess: () => setDisabling(null),
      // The disable dialog shows its own error; a switch has no submit button beside it.
      onError: (error) => {
        if (enabled)
          feedback.error(
            actionErrorMessage(error, "Couldn’t update apps. Your change was not saved."),
          );
      },
    });
  };
  let body;
  if (apps.query.isPending) body = <LoadingRows label="Loading apps" />;
  else if (!data)
    body = (
      <ErrorState error={apps.query.error} noun="apps" onRetry={() => void apps.query.refetch()} />
    );
  else
    body = (
      <SettingsSection
        title="Workspace apps"
        description="Owners and admins manage these apps for everyone in this workspace."
      >
        {orderedAppCatalog.map((entry) => {
          const label = entry.id === "messages" ? "Messages" : appLabel(entry.id);
          const enabled = data.enabledApps.includes(entry.id);
          let control;
          if (!isOptionalApp(entry.id)) control = <Tag label="Required" />;
          else if (!admin.allowed) control = <Tag label={enabled ? "Enabled" : "Disabled"} />;
          else {
            const optional = entry.id;
            control = (
              <Switch
                checked={enabled}
                disabled={update.isPending}
                accessibilityLabel={label}
                onCheckedChange={(checked) => {
                  update.reset();
                  if (!checked) setDisabling(optional);
                  else change(optional, true);
                }}
              />
            );
          }
          return (
            <View key={entry.id} className="flex-row gap-3 px-4 py-3">
              <View className="size-9 items-center justify-center rounded-lg bg-muted">
                <Icon as={appIcons[routeFor(entry.id)]} className="size-5 text-foreground" />
              </View>
              <View className="min-w-0 flex-1 gap-1">
                <Text className="text-sm font-medium">{label}</Text>
                <Text className="text-sm text-muted-foreground">{entry.description}</Text>
                <AgentSupport app={label} support={entry.agentSupport} />
              </View>
              <View className="shrink-0 items-end pt-0.5">{control}</View>
            </View>
          );
        })}
      </SettingsSection>
    );
  return (
    <SettingsPage title="Apps" description="Workspace apps apply to everyone in this workspace.">
      {body}
      {disabling ? (
        <ConfirmDialog
          title={`Disable ${appDisableCopy[disabling].label}?`}
          description={appDisableCopy[disabling].description}
          confirmLabel={`Disable ${appDisableCopy[disabling].label}`}
          pending={update.isPending}
          error={update.error}
          errorDescription="Couldn’t disable this app. Please try again."
          onConfirm={() => change(disabling, false)}
          onClose={() => {
            setDisabling(null);
            update.reset();
          }}
        />
      ) : null}
    </SettingsPage>
  );
}
