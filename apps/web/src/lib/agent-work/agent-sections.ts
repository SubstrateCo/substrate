export const agentViews = ["messages", "work"] as const;
export type AgentView = (typeof agentViews)[number];

export const agentSections = ["routines", "needs-you", "marketplace"] as const;
export type AgentSection = (typeof agentSections)[number];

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
