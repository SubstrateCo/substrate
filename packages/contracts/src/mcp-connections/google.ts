import type { CreateManagedConnection } from "./input";
import { z } from "zod";

// Logical connection identity. Dispatch always uses the selected product endpoints below.
export const GOOGLE_WORKSPACE_ENDPOINT = "https://workspacemcp.googleapis.com/mcp/v1";
export const googleWorkspaceServices = ["drive", "gmail", "calendar", "sheets"] as const;
export type GoogleWorkspaceService = (typeof googleWorkspaceServices)[number];
export const googleWorkspaceProducts = {
  drive: {
    endpoint: "https://drivemcp.googleapis.com/mcp/v1",
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
    tools: [
      "download_file_content",
      "get_file_metadata",
      "get_file_permissions",
      "get_shared_drive_metadata",
      "list_file_revisions",
      "list_recent_files",
      "list_shared_drives",
      "read_file_content",
      "search_files",
    ],
  },
  gmail: {
    endpoint: "https://gmailmcp.googleapis.com/mcp/v1",
    scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    tools: [
      "get_draft",
      "get_message",
      "get_thread",
      "list_drafts",
      "list_labels",
      "search_threads",
    ],
  },
  calendar: {
    endpoint: "https://calendarmcp.googleapis.com/mcp/v1",
    scopes: [
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/calendar.events.readonly",
      "https://www.googleapis.com/auth/calendar.events.freebusy",
    ],
    tools: ["get_event", "list_calendars", "list_events", "search_events", "suggest_time"],
  },
  sheets: {
    endpoint: "https://sheetsmcp.googleapis.com/mcp/v1",
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    tools: ["get_spreadsheet", "get_values"],
  },
} satisfies Record<GoogleWorkspaceService, { endpoint: string; scopes: string[]; tools: string[] }>;

const preset = z
  .object({
    tier: z.enum(["workspace", "personal"]),
    clientId: z.string().trim().min(1).max(500),
    secret: z
      .string()
      .min(1)
      .max(16_384)
      .regex(/^[^\r\n]+$/),
    services: z
      .array(z.enum(googleWorkspaceServices))
      .min(1)
      .max(4)
      .refine((services) => new Set(services).size === services.length),
  })
  .strict();

export function googleWorkspaceConnection(input: z.infer<typeof preset>): CreateManagedConnection {
  const parsed = preset.parse(input);
  const services = googleWorkspaceServices.filter((service) => parsed.services.includes(service));
  return {
    name: "Google Workspace",
    tier: parsed.tier,
    endpoint: GOOGLE_WORKSPACE_ENDPOINT,
    auth: "oauth",
    secret: parsed.secret,
    tools: [],
    oauth: {
      clientId: parsed.clientId,
      authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      scopes: services.flatMap((service) => googleWorkspaceProducts[service].scopes),
    },
  };
}

export function selectedGoogleWorkspaceServices(connection: {
  endpoint: string;
  auth: string;
  tools: string[];
  oauth?: { authorizationUrl: string; tokenUrl: string; scopes: string[] };
}): GoogleWorkspaceService[] | undefined {
  if (connection.endpoint !== GOOGLE_WORKSPACE_ENDPOINT) {
    if (connection.auth !== "oauth") return undefined;
    const oauth = connection.oauth;
    const googleResource = /^https:\/\/[a-z0-9-]+mcp\.googleapis\.com\/mcp\/v1$/.test(
      connection.endpoint,
    );
    const googleLogin = oauth && new URL(oauth.authorizationUrl).hostname === "accounts.google.com";
    const googleToken = oauth && new URL(oauth.tokenUrl).hostname === "oauth2.googleapis.com";
    const googleAuthority =
      oauth?.authorizationUrl === "https://accounts.google.com/o/oauth2/v2/auth" &&
      oauth.tokenUrl === "https://oauth2.googleapis.com/token";
    if ((googleResource || googleLogin || googleToken) && !(googleResource && googleAuthority)) {
      throw new Error("Use a Google MCP endpoint with Google OAuth.");
    }
    return undefined;
  }
  const oauth = connection.oauth;
  const services = googleWorkspaceServices.filter((service) =>
    googleWorkspaceProducts[service].scopes.every((scope) => oauth?.scopes.includes(scope)),
  );
  const scopes = services.flatMap((service) => googleWorkspaceProducts[service].scopes);
  const validAuthority =
    connection.auth === "oauth" &&
    oauth?.authorizationUrl === "https://accounts.google.com/o/oauth2/v2/auth" &&
    oauth.tokenUrl === "https://oauth2.googleapis.com/token";
  const validScopes =
    Boolean(oauth) &&
    scopes.length === oauth?.scopes.length &&
    new Set(oauth.scopes).size === scopes.length;
  const selectedScopesOnly = oauth?.scopes.every((scope) => scopes.includes(scope));
  const selectedToolsOnly = connection.tools.every((tool) =>
    services.some((service) =>
      googleWorkspaceProducts[service].tools.some((name) => tool === `${service}.${name}`),
    ),
  );
  const validSelection = services.length > 0 && selectedScopesOnly && selectedToolsOnly;
  if (!validAuthority || !validScopes || !validSelection)
    throw new Error("Use the Google Workspace read-only preset.");
  return services;
}
