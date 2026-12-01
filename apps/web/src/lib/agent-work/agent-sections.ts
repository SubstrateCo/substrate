export const agentViews = ["messages", "work"] as const;
export type AgentView = (typeof agentViews)[number];

export const agentSettingsPages = [
  "overview",
  "appearance",
  "running",
  "routines",
  "subscriptions",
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
  skills: "Skills",
  mcps: "MCP connections",
};
