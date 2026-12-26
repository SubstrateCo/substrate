export const agentViews = ["messages", "work", "routines", "subscriptions", "profile"] as const;
export type AgentView = (typeof agentViews)[number];

export const agentSections = [
  "routines",
  "usage",
  "needs-you",
  "marketplace",
  "connections",
] as const;
export type AgentSection = (typeof agentSections)[number];

export const agentSettingsPages = ["overview", "appearance", "running", "skills", "mcps"] as const;
export type AgentSettingsPage = (typeof agentSettingsPages)[number];

export const agentSettingsPageLabels: Record<AgentSettingsPage, string> = {
  overview: "General",
  appearance: "Appearance",
  running: "When it runs",
  skills: "Skills",
  mcps: "Connections",
};
