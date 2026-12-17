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

function catalogApp(id: AppId, description: string, skill?: string) {
  const app = id === "contacts" ? contactsApp : workspaceApps.find((item) => item.id === id)!;
  return { id, label: app.label, icon: app.icon, description, skill };
}

const catalog = [
  catalogApp(
    "files",
    "Organize files in folders and connect them to meetings, tasks, and other records.",
    "substrate-files",
  ),
  catalogApp(
    "messages",
    "Keep conversations, channels, and shared context together.",
    "substrate-messaging",
  ),
  catalogApp(
    "contacts",
    "Keep the people you work with outside the workspace, with their details.",
    "substrate-contacts",
  ),
  catalogApp(
    "interactions",
    "Record calls, meetings, emails and notes with contacts, and review them over time.",
    "substrate-contacts",
  ),
  catalogApp("agents", "Work with your agents, review requests, and manage their home desktops."),
  catalogApp(
    "tables",
    "Create typed tables and shared trackers with safe user and agent edits.",
    "substrate-tables",
  ),
  catalogApp(
    "interfaces",
    "Let agents build dashboards, boards and small tools that run on each person's device with their own access.",
    "substrate-interfaces",
  ),
  catalogApp(
    "tasks",
    "Plan projects, assign tasks, and track work. Includes Projects and CRM follow-up tasks.",
    "substrate-tasks",
  ),
  catalogApp(
    "crm",
    "Manage accounts, deals, and customer relationships. Enable independently of Tasks.",
    "substrate-crm",
  ),
  catalogApp(
    "calendar",
    "Members sync their calendars read-only. Meetings with outside attendees can create contacts and interactions.",
  ),
];

const catalogSections = [
  {
    title: "Workspace apps",
    entries: catalog.filter((entry) => !isExperimentalApp(entry.id)),
  },
  {
    title: "Experimental",
    description: experimentalAppsDescription,
    entries: catalog.filter((entry) => isExperimentalApp(entry.id)),
  },
];

const disableCopy = {
  interfaces:
    "Interfaces will be unavailable to everyone in this organization, and agents cannot build them. Their definitions and the records they show are preserved. Enable Interfaces again to restore access.",
  tables:
    "Tables and their rows will be unavailable to everyone in this organization. Existing data is preserved. Enable Tables again to restore access.",
  tasks:
    "Tasks, Projects, and CRM follow-up tasks will be unavailable to everyone in this organization. Existing projects and tasks are preserved. Enable Tasks again to restore access.",
  crm: "Accounts and deals will be unavailable to everyone in this organization. Existing CRM data is preserved. Contacts, interactions and Tasks stay available. Enable CRM again to restore access.",
  calendar:
    "Calendar and calendar settings will be unavailable to everyone in this organization. Contacts and interactions from past meetings are preserved. Enable Calendar again to restore access.",
} satisfies Record<OptionalAppId, string>;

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
  const [disabling, setDisabling] = useState<{ id: OptionalAppId; label: string } | null>(null);
  const canManage = organizationSettingsAccess(organization.data?.role).allowed;
  const change = (app: OptionalAppId, enabled: boolean) => {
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
                {section.entries.map(({ id, label, icon: Icon, description, skill }) => {
                  const controlId = `organization-app-${id}`;
                  const optional = isOptionalApp(id);
                  const enabled = data.enabledApps.includes(id);
                  return (
                    <section key={id} aria-label={label} className="py-2">
                      <Item>
                        <ItemMedia>
                          <div className="flex size-9 items-center justify-center rounded-lg bg-muted">
                            <Icon className="size-5" aria-hidden />
                          </div>
                        </ItemMedia>
                        <div className="min-w-0 flex-1 basis-48">
                          <ItemContent>
                            <ItemTitle>
                              {optional && canManage ? (
                                <Label htmlFor={controlId}>{label}</Label>
                              ) : (
                                label
                              )}
                              {isExperimentalApp(id) && <Tag>Experimental</Tag>}
                            </ItemTitle>
                            <p className="text-sm text-muted-foreground">{description}</p>
                          </ItemContent>
                        </div>
                        <div className="ml-auto">
                          <ItemActions>
                            {skill && <AppAgentSupportFooter app={label} skill={skill} />}
                            <div className="flex w-20 justify-end">
                              {!optional && <Tag>Required</Tag>}
                              {optional && !canManage && (
                                <Tag>{enabled ? "Enabled" : "Disabled"}</Tag>
                              )}
                              {optional && canManage && (
                                <Switch
                                  id={controlId}
                                  checked={enabled}
                                  disabled={pending}
                                  onCheckedChange={(checked) => {
                                    organizationMutation.reset();
                                    if (checked) change(id, true);
                                    else setDisabling({ id, label });
                                  }}
                                />
                              )}
                            </div>
                          </ItemActions>
                        </div>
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
          title={`Disable ${disabling.label}?`}
          description={disableCopy[disabling.id]}
          confirmLabel={`Disable ${disabling.label}`}
          pending={pending}
          error={error}
          errorDescription="Couldn’t disable this app. Please try again."
          onConfirm={() => change(disabling.id, false)}
          onClose={() => {
            setDisabling(null);
            organizationMutation.reset();
          }}
        />
      )}
    </SettingsPanel>
  );
}

function AppAgentSupportFooter({ app, skill }: { app: string; skill: string }) {
  return (
    <div className="flex basis-auto justify-end">
      <ItemFooter>
        <ul aria-label={`${app} agent support`} className="flex items-center gap-1">
          <SupportIcon
            icon={Blocks}
            label={`MCP enabled. Agents can read and change ${app} through MCP tools.`}
          />
          <SupportIcon
            icon={Sparkles}
            label={`Skill included. Agents get the ${skill} skill, a guide to working in ${app}.`}
          />
        </ul>
      </ItemFooter>
    </div>
  );
}

function SupportIcon({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <li>
      <ActionTooltip label={label}>
        <span
          tabIndex={0}
          role="img"
          aria-label={label}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Icon className="size-4" aria-hidden />
        </span>
      </ActionTooltip>
    </li>
  );
}
