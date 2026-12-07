export const agentViews = ["messages", "work"] as const;
export type AgentView = (typeof agentViews)[number];

export const agentSettingsPages = [
  "overview",
  "appearance",
  "running",
  "routines",
  "subscriptions",
  "memory",
  "skills",
  "mcps",
] as const;
export type AgentSettingsPage = (typeof agentSettingsPages)[number];

export const agentSettingsPageLabels: Record<AgentSettingsPage, string> = {
  overview: "General",
  appearance: "Appearance",
  running: "When it runs",
  routines: "Routines",
  subscriptions: "Subscriptions",
  memory: "Memory",
  skills: "Skills",
  mcps: "MCP connections",
};

export const agentSettingsPageDescriptions: Record<AgentSettingsPage, string> = {
  overview: "Its name, model and instructions.",
  appearance: "How it looks in messages, lists and pickers.",
  running:
    "Where it runs and which of your messages start its work. Its home desktop keeps each turn’s steps for 90 days after the turn ends.",
  routines: "Work it starts on a schedule.",
  subscriptions: "Record changes it listens for, and what it may do about them.",
  memory: "What it remembers about you and its work. Stored on its home desktop.",
  skills: "Substrate apps and the skills it can load when a task needs them.",
  mcps: "Services it can use through MCP. Connections stay on its desktop.",
};

/** The optional Substrate apps an agent can go without. */
export const agentAppCopy: Record<"tasks" | "crm", { label: string; description: string }> = {
  tasks: { label: "Tasks", description: "Create, update and assign tasks and projects." },
  crm: { label: "CRM", description: "Work with accounts, deals and pipeline stages." },
};
