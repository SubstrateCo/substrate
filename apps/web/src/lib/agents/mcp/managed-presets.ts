import { mcpCatalog, type McpCatalogEntry } from "@substrate/contracts/harness-runtime";
import {
  createManagedConnection,
  type CreateManagedConnection,
} from "@substrate/contracts/mcp-connections";
import { EXCEL_GRAPH_ENDPOINT } from "@substrate/contracts/mcp-connections/excel";
import { GOOGLE_WORKSPACE_ENDPOINT } from "@substrate/contracts/mcp-connections/google";

export type ManagedMcpPreset = {
  name: string;
  description: string;
  provider?: "excel" | "google-workspace" | "exa" | "google-developer-knowledge" | "github";
  catalogEntry?: McpCatalogEntry;
  setup: Pick<CreateManagedConnection, "name" | "endpoint" | "auth" | "headerName" | "oauth">;
};

type Provider = (ManagedMcpPreset & { desktop?: boolean }) | { provider: string; desktop: true };

const providers: Provider[] = [
  {
    name: "Google Workspace",
    description: "Read files, mail, events and spreadsheets with one sign-in.",
    provider: "google-workspace",
    setup: { name: "Google Workspace", endpoint: GOOGLE_WORKSPACE_ENDPOINT, auth: "oauth" },
  },
  {
    name: "Excel via Microsoft Graph",
    description: "Read ranges from Excel workbooks in OneDrive and SharePoint.",
    provider: "excel",
    setup: { name: "Excel via Microsoft Graph", endpoint: EXCEL_GRAPH_ENDPOINT, auth: "oauth" },
  },
  {
    name: "Exa",
    description: "Search the web and read page content. Start free or use your API key.",
    provider: "exa",
    desktop: true,
    setup: { name: "Exa", endpoint: "https://mcp.exa.ai/mcp", auth: "none" },
  },
  {
    name: "Google Developer Knowledge",
    description: "Search Google developer docs with an API key.",
    provider: "google-developer-knowledge",
    setup: {
      name: "Google Developer Knowledge",
      endpoint: "https://developerknowledge.googleapis.com/mcp",
      auth: "header",
      headerName: "X-Goog-Api-Key",
    },
  },
  {
    name: "GitHub",
    description: "Read repositories, issues and pull requests with a token.",
    provider: "github",
    desktop: true,
    setup: { name: "GitHub", endpoint: "https://api.githubcopilot.com/mcp/", auth: "bearer" },
  },
  { provider: "parallel", desktop: true },
  { provider: "linear", desktop: true },
  { provider: "notion", desktop: true },
  { provider: "atlassian", desktop: true },
  { provider: "slack", desktop: true },
  { provider: "sentry", desktop: true },
  { provider: "stripe", desktop: true },
];

const presets = providers.filter((item) => "setup" in item);
const desktopIds = new Set(providers.flatMap((item) => (item.desktop ? [item.provider] : [])));
export const desktopCatalog = mcpCatalog.filter((entry) => desktopIds.has(entry.id));

function catalogAuth(preset: ManagedMcpPreset): McpCatalogEntry["auth"] {
  if (preset.setup.auth === "oauth")
    return [
      {
        type: "oauth-client",
        clientSecret: "required",
        setupUrl:
          preset.provider === "google-workspace"
            ? "https://console.cloud.google.com/auth/clients"
            : "https://entra.microsoft.com/",
      },
    ];
  if (preset.provider === "exa")
    return [
      { type: "none", limits: "Free access has shared rate limits." },
      {
        type: "token",
        label: "API key",
        header: "x-api-key",
        prefix: "",
        setupUrl: "https://dashboard.exa.ai/api-keys",
      },
    ];
  return [
    {
      type: "token",
      label: preset.provider === "github" ? "Personal access token" : "API key",
      header: preset.setup.headerName ?? "Authorization",
      prefix: preset.setup.auth === "bearer" ? "Bearer " : "",
      setupUrl:
        preset.provider === "github"
          ? "https://github.com/settings/personal-access-tokens"
          : "https://console.cloud.google.com/apis/credentials",
    },
  ];
}

export const managedCatalogEntries: readonly McpCatalogEntry[] = presets.map((preset) => {
  const existing = mcpCatalog.find((entry) => entry.name === preset.name);
  const google = preset.provider?.startsWith("google");
  return {
    id: existing?.id ?? `managed-${preset.provider}`,
    name: preset.name,
    publisher: existing?.publisher ?? (google ? "Google" : "Microsoft"),
    description: preset.description,
    category:
      existing?.category ?? (preset.provider === "excel" ? "Finance" : "Docs and knowledge"),
    color: existing?.color ?? (preset.provider === "excel" ? "#217346" : "#4285F4"),
    logoUrl: existing?.logoUrl ?? "",
    transport: "http",
    url: preset.setup.endpoint,
    auth: catalogAuth(preset),
    docsUrl:
      existing?.docsUrl ??
      (preset.provider === "excel"
        ? "https://learn.microsoft.com/graph/api/resources/excel"
        : "https://developers.google.com/workspace/guides/configure-mcp-servers"),
  };
});

export function managedCatalogPreset(entry: McpCatalogEntry): ManagedMcpPreset {
  const preset = presets.find((item) => item.name === entry.name);
  if (!preset) throw new Error("This provider is not supported for managed connections.");
  return { ...preset, catalogEntry: entry };
}

export function managedProviderConnection(
  preset: ManagedMcpPreset,
  tier: CreateManagedConnection["tier"],
  secret: string,
  auth = preset.setup.auth,
): CreateManagedConnection {
  if (!["exa", "google-developer-knowledge", "github"].includes(preset.provider ?? ""))
    throw new Error("Use this provider's setup form.");
  const allowed = preset.provider === "exa" ? ["none", "header"] : [preset.setup.auth];
  if (!allowed.includes(auth)) throw new Error("This authentication method is not supported.");
  const input: CreateManagedConnection = {
    name: preset.name,
    endpoint: preset.setup.endpoint,
    tier,
    auth,
    tools: [],
  };
  if (auth === "header")
    input.headerName = preset.provider === "exa" ? "x-api-key" : preset.setup.headerName;
  if (auth !== "none") input.secret = secret;
  return createManagedConnection.parse(input);
}
