import type { AppId, OptionalAppId } from "@substrate/contracts/apps";
import { appIds, isOptionalApp } from "@substrate/contracts/apps";
import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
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
import {
  experimentalAppsDescription,
  isExperimentalApp,
} from "@/components/workspace/apps/experimental-apps";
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

type AppAgentSupport = { mcp: boolean; skill?: string };

const catalog = [
  {
    id: "files",
    description:
      "Organize files in folders and connect them to meetings, tasks, and other records.",
    agentSupport: { mcp: true, skill: "substrate-files" },
  },
  {
    id: "tables",
    description: "Create typed tables and shared trackers with safe user and agent edits.",
    agentSupport: { mcp: true, skill: "substrate-tables" },
  },
  {
    id: "interfaces",
    description:
      "Let agents build dashboards, boards and small tools that run on each person's device with their own access.",
    agentSupport: { mcp: true, skill: "substrate-interfaces" },
  },
  {
    id: "messages",
    description: "Keep conversations, channels, and shared context together.",
    agentSupport: { mcp: true, skill: "substrate-messaging" },
  },
  {
    id: "contacts",
    description: "Keep the people you work with outside the workspace, with their details.",
    agentSupport: { mcp: true, skill: "substrate-contacts" },
  },
  {
    id: "interactions",
    description:
      "Record calls, meetings, emails and notes with contacts, and review them over time.",
    agentSupport: { mcp: true, skill: "substrate-contacts" },
  },
  {
    id: "agents",
    description: "Work with your agents, review requests, and manage their home desktops.",
    agentSupport: { mcp: false },
  },
  {
    id: "tasks",
    description:
      "Plan projects, assign tasks, and track work. Includes Projects and CRM follow-up tasks.",
    agentSupport: { mcp: true, skill: "substrate-tasks" },
  },
  {
    id: "crm",
    description:
      "Manage accounts, deals, and customer relationships. Enable independently of Tasks.",
    agentSupport: { mcp: true, skill: "substrate-crm" },
  },
  {
    id: "calendar",
    description:
      "Members sync their calendars read-only. Meetings with outside attendees can create contacts and interactions.",
    agentSupport: { mcp: false },
  },
] as const satisfies ReadonlyArray<{
  id: AppId;
  description: string;
  agentSupport: AppAgentSupport;
}>;

/** Required apps first; the sort is stable, so each group keeps its catalog order. */
const orderedCatalog = [...catalog].sort(
  (a, b) => Number(isOptionalApp(a.id)) - Number(isOptionalApp(b.id)),
);

const catalogSections = [
  {
    title: "Workspace apps",
    entries: orderedCatalog.filter((entry) => !isExperimentalApp(entry.id)),
  },
  {
    title: "Experimental",
    description: experimentalAppsDescription,
    entries: orderedCatalog.filter((entry) => isExperimentalApp(entry.id)),
  },
];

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
  entry: (typeof catalog)[number];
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
    <SettingsPanel
      title="Apps"
      description="Owners and admins choose the apps everyone in this workspace uses."
    >
      {state.status === "loading" && <LoadingState label="Loading apps" />}
      {state.status !== "loading" && data === undefined && (
        <ErrorState
          title="Couldn’t load apps"
          description="Try again to view this organization’s apps."
          onRetry={onRetry}
        />
      )}
      {data &&
        catalogSections.map((section) => {
          if (section.entries.length === 0) return null;
          return (
            <SettingsSection
              key={section.title}
              title={section.title}
              description={section.description}
            >
              <section
                aria-label={`${section.title} list`}
                className="min-w-0 divide-y rounded-xl border bg-card px-4 sm:px-6"
              >
                {section.entries.map((entry) => {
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
                            {isExperimentalApp(entry.id) && <Tag>Experimental</Tag>}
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
              </section>
            </SettingsSection>
          );
        })}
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
