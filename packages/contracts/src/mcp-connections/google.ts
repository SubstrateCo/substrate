import type { CreateManagedConnection } from "./input";
import { z } from "zod";

// Logical connection identity. Dispatch always uses the selected product endpoints below.
export const GOOGLE_WORKSPACE_ENDPOINT = "https://workspacemcp.googleapis.com/mcp/v1";
export const googleWorkspaceServices = [
  "drive",
  "gmail",
  "calendar",
  "sheets",
  "docs",
  "slides",
  "tasks",
  "chat",
  "people",
] as const;
export type GoogleWorkspaceService = (typeof googleWorkspaceServices)[number];
const scopeUrl = (scope: string) => `https://www.googleapis.com/auth/${scope}`;
// Google Workspace /mcp/v1 tools_list references. Keep provider classification separate
// from OAuth: a scope may also authorize operations outside this catalog.
export const googleWorkspaceProducts: Record<
  GoogleWorkspaceService,
  { endpoint: string; scopes: string[]; tools: string[]; writeScopes: string[]; writes: string[] }
> = {
  drive: {
    endpoint: "https://drivemcp.googleapis.com/mcp/v1",
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
    writeScopes: ["drive"],
    writes: [
      "create_file",
      "copy_file",
      "update_file",
      "upload_file_revision",
      "add_comment_reply",
      "resolve_comment_thread",
    ],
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
    writeScopes: ["gmail.modify"],
    writes: [
      "create_draft",
      "update_draft",
      "send_message",
      "reply",
      "forward",
      "label_message",
      "label_thread",
      "unlabel_message",
      "unlabel_thread",
      "update_message_labels",
      "create_label",
      "update_label",
      "trash_message",
      "trash_thread",
      "untrash_message",
      "untrash_thread",
    ],
    tools: [
      "get_draft",
      "get_message",
      "get_thread",
      "list_drafts",
      "list_labels",
      "list_filters",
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
    writeScopes: ["calendar.calendarlist.readonly", "calendar.events"],
    writes: ["create_event", "update_event", "respond_to_event", "delete_event"],
  },
  sheets: {
    endpoint: "https://sheetsmcp.googleapis.com/mcp/v1",
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    tools: ["get_spreadsheet", "get_values"],
    writeScopes: ["spreadsheets"],
    writes: [
      "update_spreadsheet",
      "update_values",
      "update_formulas",
      "insert_dimension",
      "append_values",
      "batch_clear_values",
      "copy_sheet_to_another_spreadsheet",
    ],
  },
  docs: {
    endpoint: "https://docsmcp.googleapis.com/mcp/v1",
    scopes: [scopeUrl("documents.readonly")],
    tools: ["read_doc"],
    writeScopes: ["documents"],
    writes: ["update_doc"],
  },
  slides: {
    endpoint: "https://slidesmcp.googleapis.com/mcp/v1",
    scopes: [scopeUrl("presentations.readonly")],
    tools: ["read_presentation", "read_slide_page", "read_slide_page_thumbnail"],
    writeScopes: ["presentations"],
    writes: ["update_presentation"],
  },
  tasks: {
    endpoint: "https://tasksmcp.googleapis.com/mcp/v1",
    scopes: [scopeUrl("tasks.readonly")],
    tools: ["get_task", "list_task_lists", "list_tasks"],
    writeScopes: ["tasks"],
    writes: [
      "create_task",
      "create_task_list",
      "update_task",
      "update_task_list",
      "complete_task",
      "uncomplete_task",
      "move_task",
      "delete_task",
      "undelete_task",
    ],
  },
  chat: {
    endpoint: "https://chatmcp.googleapis.com/mcp/v1",
    scopes: ["chat.messages.readonly", "chat.spaces.readonly", "chat.users.readstate.readonly"].map(
      scopeUrl,
    ),
    tools: ["list_messages", "search_messages", "search_conversations"],
    writeScopes: [
      "chat.messages.readonly",
      "chat.spaces.readonly",
      "chat.users.readstate.readonly",
      "chat.messages.create",
      "chat.messages.reactions.create",
    ],
    writes: ["send_message", "add_reaction"],
  },
  people: {
    endpoint: "https://people.googleapis.com/mcp/v1",
    scopes: [scopeUrl("contacts.readonly")],
    tools: ["search_contacts"],
    writeScopes: ["contacts.readonly"],
    writes: [],
  },
};

export const googleSelection = z
  .object({
    services: z
      .array(z.enum(googleWorkspaceServices))
      .min(1)
      .max(googleWorkspaceServices.length)
      .refine((services) => new Set(services).size === services.length),
    access: z.enum(["read", "write"]),
  })
  .strict();
export type GoogleSelection = z.infer<typeof googleSelection>;
export const googleConsent = googleSelection.extend({
  alias: z
    .string()
    .trim()
    .max(60)
    .regex(/^[^\p{Cc}\p{Cf}]*$/u)
    .optional(),
  confirmExpansion: z.boolean(),
  revision: z.number().int().positive(),
});
export type GoogleConsent = z.infer<typeof googleConsent>;
export type GoogleAccount = GoogleSelection & {
  sub: string;
  email: string;
  alias?: string;
  tools: string[];
  revision: number;
};

export function googleWorkspacePolicy(selection: GoogleSelection) {
  const { services, access } = googleSelection.parse(selection);
  const selected = googleWorkspaceServices.filter((s) => services.includes(s));
  const write = access === "write";
  return {
    scopes: [
      "openid",
      "email",
      ...selected.flatMap((s) =>
        write
          ? googleWorkspaceProducts[s].writeScopes.map(scopeUrl)
          : googleWorkspaceProducts[s].scopes,
      ),
    ],
    tools: selected.flatMap((s) => {
      const product = googleWorkspaceProducts[s];
      return [...product.tools, ...(write ? product.writes : [])].map((name) => `${s}.${name}`);
    }),
  };
}

export function classifyGoogleWorkspaceTool(endpoint: string, name: string) {
  const service = googleWorkspaceServices.find(
    (s) => googleWorkspaceProducts[s].endpoint === endpoint,
  );
  if (!service) return undefined;
  const bare = name.startsWith(`${service}.`) ? name.slice(service.length + 1) : name;
  const product = googleWorkspaceProducts[service];
  if (product.tools.includes(bare)) return "read";
  if (product.writes.includes(bare)) return "write";
  return undefined;
}

const preset = z
  .object({
    tier: z.enum(["workspace", "personal"]),
    clientId: z.string().trim().min(1).max(500),
    secret: z
      .string()
      .min(1)
      .max(16_384)
      .regex(/^[^\r\n]+$/),
    services: googleSelection.shape.services,
    access: googleSelection.shape.access.optional(),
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
      scopes: googleWorkspacePolicy({ services, access: parsed.access ?? "read" }).scopes,
    },
  };
}

export function googleWorkspaceSelection(connection: {
  endpoint: string;
  auth: string;
  tools: string[];
  oauth?: { authorizationUrl: string; tokenUrl: string; scopes: string[] };
}): GoogleSelection | undefined {
  if (connection.endpoint !== GOOGLE_WORKSPACE_ENDPOINT) {
    if (connection.auth !== "oauth") return undefined;
    const oauth = connection.oauth;
    const googleResource = /^https:\/\/[a-z0-9-]+mcp\.googleapis\.com\/mcp\/v1$/.test(
      connection.endpoint,
    );
    const googleLogin = oauth && new URL(oauth.authorizationUrl).hostname === "accounts.google.com";
    const googleToken = oauth && new URL(oauth.tokenUrl).hostname === "oauth2.googleapis.com";
    if (googleResource || googleLogin || googleToken) {
      throw new Error("Use the Google Workspace preset.");
    }
    return undefined;
  }
  const oauth = connection.oauth;
  const validAuthority =
    connection.auth === "oauth" &&
    oauth?.authorizationUrl === "https://accounts.google.com/o/oauth2/v2/auth" &&
    oauth.tokenUrl === "https://oauth2.googleapis.com/token";
  if (validAuthority) {
    for (const access of ["read", "write"] as const) {
      const services = googleWorkspaceServices.filter((service) => {
        const product = googleWorkspaceProducts[service];
        const scopes = access === "write" ? product.writeScopes.map(scopeUrl) : product.scopes;
        return scopes.every((scope) => oauth.scopes.includes(scope));
      });
      if (!services.length) continue;
      const policy = googleWorkspacePolicy({ services, access });
      if (
        policy.scopes.length === oauth.scopes.length &&
        policy.scopes.every((scope) => oauth.scopes.includes(scope)) &&
        connection.tools.every((tool) => policy.tools.includes(tool))
      )
        return { services, access };
    }
  }
  throw new Error("Use the Google Workspace preset.");
}

export function selectedGoogleWorkspaceServices(
  connection: Parameters<typeof googleWorkspaceSelection>[0],
) {
  return googleWorkspaceSelection(connection)?.services;
}
