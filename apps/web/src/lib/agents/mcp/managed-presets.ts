import { mcpCatalog, type McpCatalogEntry } from "@substrate/contracts/harness-runtime";
import type { CreateManagedConnection } from "@substrate/contracts/mcp-connections";
import { EXCEL_GRAPH_ENDPOINT } from "@substrate/contracts/mcp-connections/excel";

export type ManagedMcpPreset = {
  name: string;
  description: string;
  provider?: "excel";
  catalogEntry?: McpCatalogEntry;
  setup: Pick<CreateManagedConnection, "name" | "endpoint" | "auth" | "headerName" | "oauth">;
};

export const managedMcpPresets: ManagedMcpPreset[] = [
  {
    name: "Excel via Microsoft Graph",
    description: "Read ranges from Excel workbooks.",
    provider: "excel",
    setup: {
      name: "Excel via Microsoft Graph",
      endpoint: EXCEL_GRAPH_ENDPOINT,
      auth: "oauth",
    },
  },
  {
    name: "Exa",
    description: "Search the web and read page content.",
    setup: {
      name: "Exa",
      endpoint: "https://mcp.exa.ai/mcp",
      auth: "header",
      headerName: "x-api-key",
    },
  },
  {
    name: "Google Developer Knowledge",
    description: "Search Google developer documentation.",
    setup: {
      name: "Google Developer Knowledge",
      endpoint: "https://developerknowledge.googleapis.com/mcp",
      auth: "header",
      headerName: "X-Goog-Api-Key",
    },
  },
  {
    name: "Google Sheets",
    description: "Read Google Sheets spreadsheets.",
    setup: {
      name: "Google Sheets",
      endpoint: "https://sheetsmcp.googleapis.com/mcp/v1",
      auth: "oauth",
      oauth: {
        clientId: "",
        authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
        tokenUrl: "https://oauth2.googleapis.com/token",
        scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
      },
    },
  },
];

export const managedCatalogEntries: readonly McpCatalogEntry[] = [
  ...mcpCatalog,
  ...managedMcpPresets.flatMap((preset): McpCatalogEntry[] => {
    if (mcpCatalog.some((entry) => entry.name === preset.name)) return [];
    return [
      {
        id: `managed-${preset.name.toLowerCase().replaceAll(" ", "-")}`,
        name: preset.name,
        publisher: preset.name.startsWith("Google") ? "Google" : "Microsoft",
        description: preset.description,
        category: preset.provider === "excel" ? "Finance" : "Docs and knowledge",
        color: "#6B7280",
        logoUrl: "",
        transport: "http",
        url: preset.setup.endpoint,
        auth:
          preset.setup.auth === "oauth"
            ? [
                {
                  type: "oauth-client",
                  clientSecret: "required",
                  setupUrl:
                    preset.provider === "excel"
                      ? "https://entra.microsoft.com/"
                      : "https://console.cloud.google.com/",
                },
              ]
            : [
                {
                  type: "token",
                  header: preset.setup.headerName ?? "",
                  prefix: "",
                  label: "API key",
                  setupUrl: "https://console.cloud.google.com/",
                },
              ],
        docsUrl:
          preset.provider === "excel"
            ? "https://learn.microsoft.com/graph/api/resources/excel"
            : "https://developers.google.com/workspace/guides/configure-mcp-servers",
      },
    ];
  }),
];

export function managedCatalogPreset(entry: McpCatalogEntry): ManagedMcpPreset {
  const preset = managedMcpPresets.find((item) => item.name === entry.name);
  if (preset) return { ...preset, catalogEntry: entry };
  const method = entry.auth[0];
  const setup: ManagedMcpPreset["setup"] = { name: entry.name, endpoint: entry.url, auth: "oauth" };
  if (method.type === "none") setup.auth = "none";
  else if (
    method.type === "token" &&
    method.header.toLowerCase() === "authorization" &&
    method.prefix === "Bearer "
  )
    setup.auth = "bearer";
  else if (method.type === "token" && !method.prefix) {
    setup.auth = "header";
    setup.headerName = method.header;
  } else {
    setup.oauth = {
      clientId: "",
      authorizationUrl: "",
      tokenUrl: "",
      scopes:
        method.type === "oauth" || method.type === "oauth-client" ? (method.scopes ?? []) : [],
    };
  }
  return { name: entry.name, description: entry.description, setup, catalogEntry: entry };
}
