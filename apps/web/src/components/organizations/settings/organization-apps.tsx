import type { AppId, OptionalAppId } from "@substrate/contracts/apps";
import { appIds, isOptionalApp } from "@substrate/contracts/apps";
import {
  appDisableCopy,
  orderedAppCatalog,
  type appCatalog,
  type AppAgentSupport,
} from "@substrate/contracts/apps/catalog";
import { organizationSettingsAccess } from "@substrate/contracts/auth/settings-access";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { SettingsPanel } from "@/components/layout/settings-page";
import { SettingsSection } from "@/components/layout/settings-section";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemFooter,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { contactsApp, workspaceApps } from "@/components/workspace/apps/workspace-apps";
import { resourceState } from "@/lib/resource-state";
import {
  organizationAppsOptions,
  useUpdateOrganizationApps,
} from "@/queries/organizations/apps/apps";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import { useRealtimeLive } from "@/queries/realtime/health";
import { Blocks, Sparkles, type LucideIcon } from "lucide-react";
import { toast } from "sonner";

type AppCardMode =
  | { kind: "required" }
  | { kind: "editable"; enabled: boolean; pending: boolean; onChange: (enabled: boolean) => void }
  | { kind: "readOnly"; enabled: boolean };

function appCardMode({
  entry,
  canChange,
  enabled,
  pending,
  onChange,
}: {
  entry: (typeof appCatalog)[number];
  canChange: boolean;
  enabled: boolean;
  pending: boolean;
  onChange: (app: OptionalAppId, enabled: boolean) => void;
}): AppCardMode {
  const app = entry.id;
  if (!isOptionalApp(app)) return { kind: "required" };
  if (!canChange) return { kind: "readOnly", enabled };
  return { kind: "editable", enabled, pending, onChange: (checked) => onChange(app, checked) };
}

export function OrganizationApps({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const live = useRealtimeLive(organizationId);
  const settings = useQuery(organizationAppsOptions(organizationId, userId, live));
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const organizationMutation = useUpdateOrganizationApps(organizationId, userId);
  const pending = organizationMutation.isPending;
  const error = organizationMutation.error;
  const [disabling, setDisabling] = useState<OptionalAppId | null>(null);
  const canManage = organizationSettingsAccess(organization.data?.role).allowed;
  const change = (app: AppId, enabled: boolean) => {
    if (!settings.data) return;
    if (!canManage) return;
    const current = settings.data.enabledApps;
    const next = appIds.filter((item) => (item === app ? enabled : current.includes(item)));
    organizationMutation.mutate(next, {
      onSuccess: () => setDisabling(null),
      // The disable dialog shows its own error; a switch has no submit button beside it.
      onError: (mutationError) => {
        if (enabled)
          toast.error(
            actionErrorMessage(mutationError, "Couldn’t update apps. Your change was not saved."),
          );
      },
    });
  };
  const state = resourceState(settings);
  const { data } = state;
  const onRetry = () => void settings.refetch();
  return (
    <SettingsPanel title="Apps" description="Workspace apps apply to everyone in this workspace.">
      {state.status === "loading" && <LoadingState label="Loading apps" />}
      {state.status !== "loading" && data === undefined && (
        <ErrorState
          title="Couldn’t load apps"
          description="Try again to view this organization’s apps."
          onRetry={onRetry}
        />
      )}
      {data && (
        <SettingsSection
          title="Workspace apps"
          description="Owners and admins manage these apps for everyone in this workspace."
        >
          <div className="min-w-0 divide-y rounded-xl border bg-card px-4 sm:px-6">
            {orderedAppCatalog.map((entry) => {
              const app =
                entry.id === "contacts"
                  ? contactsApp
                  : workspaceApps.find((item) => item.id === entry.id)!;
              const Icon = app.icon;
              const controlId = `organization-app-${entry.id}`;
              const mode = appCardMode({
                entry,
                canChange: canManage,
                enabled: data.enabledApps.includes(entry.id),
                pending,
                onChange: (optionalApp, checked) => {
                  organizationMutation.reset();
                  if (!checked) setDisabling(optionalApp);
                  else change(optionalApp, true);
                },
              });
              return (
                <section key={entry.id} aria-label={app.label} className="py-2">
                  <Item>
                    <ItemMedia>
                      <div className="flex size-9 items-center justify-center rounded-lg bg-muted">
                        <Icon className="size-5" aria-hidden />
                      </div>
                    </ItemMedia>
                    <ItemContent className="min-w-0 basis-48">
                      <ItemTitle>
                        {mode.kind === "editable" ? (
                          <Label htmlFor={controlId}>{app.label}</Label>
                        ) : (
                          app.label
                        )}
                      </ItemTitle>
                      <p className="text-sm text-muted-foreground">{entry.description}</p>
                    </ItemContent>
                    <ItemActions className="ml-auto">
                      <AppAgentSupportFooter app={app.label} support={entry.agentSupport} />
                      <div className="flex w-20 justify-end">
                        <AppControl id={controlId} mode={mode} />
                      </div>
                    </ItemActions>
                  </Item>
                </section>
              );
            })}
          </div>
        </SettingsSection>
      )}
      {disabling && (
        <ConfirmDialog
          title={`Disable ${appDisableCopy[disabling].label}?`}
          description={appDisableCopy[disabling].description}
          confirmLabel={`Disable ${appDisableCopy[disabling].label}`}
          pending={pending}
          error={error}
          errorDescription="Couldn’t disable this app. Please try again."
          onConfirm={() => change(disabling, false)}
          onClose={() => {
            setDisabling(null);
            organizationMutation.reset();
          }}
        />
      )}
    </SettingsPanel>
  );
}

function AppControl({ id, mode }: { id: string; mode: AppCardMode }) {
  if (mode.kind === "required") return <Tag>Required</Tag>;
  if (mode.kind === "readOnly") return <Tag>{mode.enabled ? "Enabled" : "Disabled"}</Tag>;
  return (
    <Switch
      id={id}
      checked={mode.enabled}
      disabled={mode.pending}
      onCheckedChange={mode.onChange}
    />
  );
}

function AppAgentSupportFooter({ app, support }: { app: string; support: AppAgentSupport }) {
  if (!support.mcp && !support.skill) return null;
  return (
    <ItemFooter className="basis-auto justify-end">
      <ul aria-label={`${app} agent support`} className="flex items-center gap-1">
        {support.mcp && (
          <SupportIcon
            icon={Blocks}
            label="MCP enabled"
            description={`Agents can read and change ${app} through MCP tools.`}
          />
        )}
        {support.skill && (
          <SupportIcon
            icon={Sparkles}
            label="Skill included"
            description={`Agents get the ${support.skill} skill, a guide to working in ${app}.`}
          />
        )}
      </ul>
    </ItemFooter>
  );
}

function SupportIcon({
  icon: Icon,
  label,
  description,
}: {
  icon: LucideIcon;
  label: string;
  description: string;
}) {
  return (
    <li>
      <ActionTooltip label={`${label}. ${description}`}>
        <span
          tabIndex={0}
          role="img"
          aria-label={`${label}. ${description}`}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Icon className="size-4" aria-hidden />
        </span>
      </ActionTooltip>
    </li>
  );
}
