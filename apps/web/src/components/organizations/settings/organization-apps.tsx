import type { AppId, OptionalAppId } from "@substrate/contracts/apps";
import { organizationAppIds } from "@substrate/contracts/apps";
import { organizationSettingsAccess } from "@substrate/contracts/auth/settings-access";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import type { AppAgentSupport } from "./app-agent-support";
import { AppCard, type AppCardMode } from "./app-card";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { ErrorState } from "@/components/feedback/error-state";
import { LoadingState } from "@/components/feedback/loading-state";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { SettingsPanel } from "@/components/layout/settings-page";
import { SettingsSection } from "@/components/layout/settings-section";
import { contactsApp, workspaceApps } from "@/components/workspace/workspace-apps";
import { resourceState, type ResourceState } from "@/lib/resource-state";
import { organizationAppsOptions, useUpdateOrganizationApps } from "@/queries/organizations/apps";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";

const catalog = [
  {
    id: "files",
    description:
      "Organize files in folders and connect them to meetings, tasks, and other records.",
    required: true,
    agentSupport: { mcp: true, skill: "substrate-files" },
  },
  {
    id: "tables",
    description: "Create typed tables and shared trackers with safe user and agent edits.",
    required: false,
    agentSupport: { mcp: true, skill: "substrate-tables" },
  },
  {
    id: "interfaces",
    description:
      "Let agents build dashboards, boards and small tools that run on each person's device with their own access.",
    required: false,
    agentSupport: { mcp: true, skill: "substrate-interfaces" },
  },
  {
    id: "messages",
    description: "Keep conversations, channels, and shared context together.",
    required: true,
    agentSupport: { mcp: true, skill: "substrate-messaging" },
  },
  {
    id: "contacts",
    description: "Keep the people you work with outside the workspace, with their details.",
    required: true,
    agentSupport: { mcp: true, skill: "substrate-contacts" },
  },
  {
    id: "interactions",
    description:
      "Record calls, meetings, emails and notes with contacts, and review them over time.",
    required: true,
    agentSupport: { mcp: true, skill: "substrate-contacts" },
  },
  {
    id: "agents",
    description: "Work with your agents, review requests, and manage their home desktops.",
    required: true,
    agentSupport: { mcp: false },
  },
  {
    id: "tasks",
    description:
      "Plan projects, assign tasks, and track work. Includes Projects and CRM follow-up tasks.",
    required: false,
    agentSupport: { mcp: true, skill: "substrate-tasks" },
  },
  {
    id: "crm",
    description:
      "Manage accounts, deals, and customer relationships. Enable independently of Tasks.",
    required: false,
    agentSupport: { mcp: true, skill: "substrate-crm" },
  },
  {
    id: "calendar",
    description:
      "Members sync their calendars read-only. Meetings with outside attendees can create contacts and interactions.",
    required: false,
    agentSupport: { mcp: false },
  },
] as const satisfies ReadonlyArray<{
  id: AppId;
  description: string;
  required: boolean;
  agentSupport: AppAgentSupport;
}>;

/** Required apps first; the sort is stable, so each group keeps its catalog order. */
const orderedCatalog = [...catalog].sort((a, b) => Number(b.required) - Number(a.required));

const disableCopy = {
  interfaces: {
    label: "Interfaces",
    description:
      "Interfaces will be unavailable to everyone in this organization, and agents cannot build them. Their definitions and the records they show are preserved. Enable Interfaces again to restore access.",
  },
  tables: {
    label: "Tables",
    description:
      "Tables and their rows will be unavailable to everyone in this organization. Existing data is preserved. Enable Tables again to restore access.",
  },
  tasks: {
    label: "Tasks",
    description:
      "Tasks, Projects, and CRM follow-up tasks will be unavailable to everyone in this organization. Existing projects and tasks are preserved. Enable Tasks again to restore access.",
  },
  crm: {
    label: "CRM",
    description:
      "Accounts and deals will be unavailable to everyone in this organization. Existing CRM data is preserved. Contacts, interactions and Tasks stay available. Enable CRM again to restore access.",
  },
  calendar: {
    label: "Calendar",
    description:
      "Calendar and calendar settings will be unavailable to everyone in this organization. Contacts and interactions from past meetings are preserved. Enable Calendar again to restore access.",
  },
} as const satisfies Record<OptionalAppId, { label: string; description: string }>;

function appCardMode({
  entry,
  canChange,
  enabled,
  pending,
  onChange,
}: {
  entry: (typeof catalog)[number];
  canChange: boolean;
  enabled: boolean;
  pending: boolean;
  onChange: (app: OptionalAppId, enabled: boolean) => void;
}): AppCardMode {
  if (entry.required) return { kind: "required" };
  if (!canChange) return { kind: "readOnly", enabled };
  const app = entry.id;
  return { kind: "editable", enabled, pending, onChange: (checked) => onChange(app, checked) };
}

export function OrganizationApps({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const settings = useQuery(organizationAppsOptions(organizationId, userId));
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const organizationMutation = useUpdateOrganizationApps(organizationId, userId);
  const pending = organizationMutation.isPending;
  const error = organizationMutation.error;
  const reset = () => {
    organizationMutation.reset();
  };
  const [disabling, setDisabling] = useState<OptionalAppId | null>(null);
  const canManage = organizationSettingsAccess(organization.data?.role).allowed;
  const change = (app: AppId, enabled: boolean) => {
    if (!settings.data) return;
    if (!canManage) return;
    const current = settings.data.enabledApps;
    const next = organizationAppIds.filter((item) =>
      item === app ? enabled : current.includes(item),
    );
    organizationMutation.mutate(next, { onSuccess: () => setDisabling(null) });
  };
  return (
    <SettingsPanel title="Apps" description="Workspace apps apply to everyone in this workspace.">
      <AppsLoadState state={resourceState(settings)} onRetry={() => void settings.refetch()}>
        {(data) => (
          <>
            <SettingsSection
              title="Workspace apps"
              description="Owners and admins manage these apps for everyone in this workspace."
            >
              <div className="min-w-0 divide-y rounded-xl border bg-card px-4 sm:px-6">
                {orderedCatalog.map((entry) => {
                  const app =
                    entry.id === "contacts"
                      ? contactsApp
                      : workspaceApps.find((item) => item.id === entry.id)!;
                  return (
                    <AppCard
                      key={entry.id}
                      id={entry.id}
                      label={app.label}
                      icon={app.icon}
                      description={entry.description}
                      agentSupport={entry.agentSupport}
                      mode={appCardMode({
                        entry,
                        canChange: canManage,
                        enabled: data.enabledApps.includes(entry.id),
                        pending,
                        onChange: (app, checked) => {
                          reset();
                          if (!checked) setDisabling(app);
                          else change(app, true);
                        },
                      })}
                    />
                  );
                })}
              </div>
            </SettingsSection>
            {error && !disabling && (
              <ErrorState
                title="Couldn’t update apps"
                description="Your change was not saved. Please try again."
              />
            )}
          </>
        )}
      </AppsLoadState>
      {disabling && (
        <ConfirmDialog
          title={`Disable ${disableCopy[disabling].label}?`}
          description={disableCopy[disabling].description}
          confirmLabel={`Disable ${disableCopy[disabling].label}`}
          pending={pending}
          error={error}
          errorDescription="Couldn’t disable this app. Please try again."
          onConfirm={() => change(disabling, false)}
          onClose={() => {
            setDisabling(null);
            reset();
          }}
        />
      )}
    </SettingsPanel>
  );
}

function AppsLoadState<T>({
  state,
  onRetry,
  children,
}: {
  state: ResourceState<T>;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  if (state.status === "loading") return <LoadingState label="Loading apps" />;
  if (state.data === undefined)
    return (
      <ErrorState
        title="Couldn’t load apps"
        description="Try again to view this organization’s apps."
        onRetry={onRetry}
      />
    );
  return (
    <>
      {state.status === "stale" && <StaleNotice title="Couldn’t load apps" onRetry={onRetry} />}
      {children(state.data)}
    </>
  );
}
