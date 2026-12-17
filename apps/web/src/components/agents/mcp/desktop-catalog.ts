import { mcpCatalog } from "@substrate/contracts/harness-runtime";

// Only providers with a supported desktop setup belong here, not the full directory.
const providerIds = new Set([
  "github",
  "exa",
  "parallel",
  "linear",
  "notion",
  "atlassian",
  "slack",
  "sentry",
  "stripe",
]);

export const desktopCatalog = mcpCatalog.filter((entry) => providerIds.has(entry.id));
