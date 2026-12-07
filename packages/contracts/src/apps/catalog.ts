import { isOptionalApp, type AppId, type OptionalAppId } from "./index.ts";

/** What agents get for an app: its MCP tools, and the skill that guides them. */
export type AppAgentSupport = { mcp: boolean; skill?: string };

/** Each app with the description its settings show, as the web Apps settings list them. */
export const appCatalog = [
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
export const orderedAppCatalog = [...appCatalog].sort(
  (a, b) => Number(isOptionalApp(a.id)) - Number(isOptionalApp(b.id)),
);

/** What disabling an optional app does, for its confirmation. */
export const appDisableCopy = {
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
