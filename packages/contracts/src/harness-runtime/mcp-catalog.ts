import type { McpConnectionInput } from "./mcp-connections.ts";

/**
 * Substrate's built-in list of hosted MCP servers for common work tools. Each entry says how a
 * desktop client signs in, so the owner only picks an entry and signs in.
 */

export const mcpCatalogCategories = [
  "Projects",
  "Docs and knowledge",
  "Communication",
  "Engineering",
  "Sales and support",
  "Files",
  "Meetings",
  "Finance",
] as const;
export type McpCatalogCategory = (typeof mcpCatalogCategories)[number];

/**
 * oauth: the server supports dynamic client registration; signing in is one click.
 * oauth-client: the provider only accepts registered apps. The owner creates one and enters
 * its client ID (and secret, when the provider requires one).
 * token: the owner pastes an API key or personal access token.
 */
export type McpCatalogAuth =
  | { type: "oauth"; scopes?: string[] }
  | {
      type: "oauth-client";
      clientSecret: "required" | "optional";
      scopes?: string[];
      /** Where to create the OAuth app. */
      setupUrl: string;
    }
  | {
      type: "token";
      label: string;
      /** The request header, and the text before the token. */
      header: string;
      prefix: string;
      setupUrl: string;
    };

export interface McpCatalogEntry {
  id: string;
  name: string;
  publisher: string;
  description: string;
  category: McpCatalogCategory;
  /** A brand-like color for the entry's badge. */
  color: string;
  transport: "http" | "sse";
  url: string;
  /** The first way is the default. */
  auth: [McpCatalogAuth, ...McpCatalogAuth[]];
  docsUrl: string;
  /** Shown before setup, such as an admin approval the workspace may need. */
  note?: string;
  /** The provider marks the server as a preview. */
  preview?: boolean;
}

const oauth: McpCatalogAuth = { type: "oauth" };

/** A fixed redirect port for providers that need the exact redirect URI registered. */
export const mcpOAuthCallbackPort = 47627;
export const mcpOAuthRedirectPath = "/oauth/callback";
export const mcpOAuthRedirectUri = (port = mcpOAuthCallbackPort) =>
  `http://127.0.0.1:${port}${mcpOAuthRedirectPath}`;

export const mcpCatalog: readonly McpCatalogEntry[] = [
  {
    id: "linear",
    name: "Linear",
    publisher: "Linear",
    description: "Find, create and update issues, projects and comments.",
    category: "Projects",
    color: "#5E6AD2",
    transport: "http",
    url: "https://mcp.linear.app/mcp",
    auth: [
      oauth,
      {
        type: "token",
        label: "API key",
        header: "Authorization",
        prefix: "Bearer ",
        setupUrl: "https://linear.app/settings/account/security",
      },
    ],
    docsUrl: "https://linear.app/docs/mcp",
  },
  {
    id: "notion",
    name: "Notion",
    publisher: "Notion",
    description: "Search, read and edit pages and databases.",
    category: "Docs and knowledge",
    color: "#191919",
    transport: "http",
    url: "https://mcp.notion.com/mcp",
    auth: [oauth],
    docsUrl: "https://developers.notion.com/guides/mcp/get-started-with-mcp",
  },
  {
    id: "atlassian",
    name: "Atlassian",
    publisher: "Atlassian",
    description: "Work with Jira issues and Confluence pages.",
    category: "Projects",
    color: "#0C66E4",
    transport: "http",
    url: "https://mcp.atlassian.com/v2/mcp",
    auth: [oauth],
    docsUrl: "https://support.atlassian.com/atlassian-ai-gateway/docs/configure-oauth-2-1/",
    note: "Your Atlassian admin may need to allow MCP clients first.",
  },
  {
    id: "asana",
    name: "Asana",
    publisher: "Asana",
    description: "Read and update tasks, projects and goals.",
    category: "Projects",
    color: "#F06A6A",
    transport: "http",
    url: "https://mcp.asana.com/v2/mcp",
    auth: [oauth],
    docsUrl: "https://developers.asana.com/docs/using-asanas-mcp-server",
  },
  {
    id: "clickup",
    name: "ClickUp",
    publisher: "ClickUp",
    description: "Manage tasks, docs and spaces.",
    category: "Projects",
    color: "#7B68EE",
    transport: "http",
    url: "https://mcp.clickup.com/mcp",
    auth: [oauth],
    docsUrl: "https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server",
  },
  {
    id: "todoist",
    name: "Todoist",
    publisher: "Doist",
    description: "Add, find and complete tasks.",
    category: "Projects",
    color: "#E44332",
    transport: "http",
    url: "https://ai.todoist.net/mcp",
    auth: [oauth],
    docsUrl: "https://www.todoist.com/help/articles/connect-todoist-to-an-ai-assistant-xMSzFfHng",
  },
  {
    id: "airtable",
    name: "Airtable",
    publisher: "Airtable",
    description: "Read and write records in your bases.",
    category: "Projects",
    color: "#18BFFF",
    transport: "http",
    url: "https://mcp.airtable.com/mcp",
    auth: [oauth],
    docsUrl: "https://support.airtable.com/articles/9897799762",
  },
  {
    id: "slack",
    name: "Slack",
    publisher: "Slack",
    description: "Search messages and channels, and post replies.",
    category: "Communication",
    color: "#4A154B",
    transport: "http",
    url: "https://mcp.slack.com/mcp",
    auth: [
      {
        type: "oauth-client",
        clientSecret: "required",
        setupUrl: "https://api.slack.com/apps",
      },
    ],
    docsUrl: "https://docs.slack.dev/ai/slack-mcp-server/",
    note: "Slack accepts only registered apps. An internal app in your workspace works.",
  },
  {
    id: "intercom",
    name: "Intercom",
    publisher: "Intercom",
    description: "Search conversations, contacts and help articles.",
    category: "Sales and support",
    color: "#1F8DED",
    transport: "http",
    url: "https://mcp.intercom.com/mcp",
    auth: [oauth],
    docsUrl: "https://developers.intercom.com/docs/guides/mcp",
  },
  {
    id: "hubspot",
    name: "HubSpot",
    publisher: "HubSpot",
    description: "Read and update contacts, companies and deals.",
    category: "Sales and support",
    color: "#FF7A59",
    transport: "http",
    url: "https://mcp.hubspot.com/",
    auth: [
      {
        type: "oauth-client",
        clientSecret: "required",
        setupUrl:
          "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server",
      },
    ],
    docsUrl:
      "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server",
    note: "In HubSpot, create the app as an MCP auth app.",
  },
  {
    id: "github",
    name: "GitHub",
    publisher: "GitHub",
    description: "Work with repositories, issues and pull requests.",
    category: "Engineering",
    color: "#24292F",
    transport: "http",
    url: "https://api.githubcopilot.com/mcp/",
    auth: [
      {
        type: "token",
        label: "Personal access token",
        header: "Authorization",
        prefix: "Bearer ",
        setupUrl: "https://github.com/settings/personal-access-tokens/new",
      },
      {
        type: "oauth-client",
        clientSecret: "required",
        setupUrl: "https://github.com/settings/applications/new",
      },
    ],
    docsUrl: "https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md",
  },
  {
    id: "sentry",
    name: "Sentry",
    publisher: "Sentry",
    description: "Look up issues, errors and releases.",
    category: "Engineering",
    color: "#362D59",
    transport: "http",
    url: "https://mcp.sentry.dev/mcp",
    auth: [oauth],
    docsUrl: "https://mcp.sentry.dev/",
  },
  {
    id: "google-drive",
    name: "Google Drive",
    publisher: "Google",
    description: "Search and read files in Drive.",
    category: "Files",
    color: "#1A73E8",
    transport: "http",
    url: "https://drivemcp.googleapis.com/mcp/v1",
    auth: [
      {
        type: "oauth-client",
        clientSecret: "required",
        setupUrl: "https://console.cloud.google.com/apis/credentials",
      },
    ],
    docsUrl: "https://developers.google.com/workspace/guides/configure-mcp-servers",
    note: "Use a Desktop app client, and turn on the Drive MCP API in the same Google Cloud project.",
    preview: true,
  },
  {
    id: "gmail",
    name: "Gmail",
    publisher: "Google",
    description: "Search and read mail, and draft replies.",
    category: "Communication",
    color: "#EA4335",
    transport: "http",
    url: "https://gmailmcp.googleapis.com/mcp/v1",
    auth: [
      {
        type: "oauth-client",
        clientSecret: "required",
        setupUrl: "https://console.cloud.google.com/apis/credentials",
      },
    ],
    docsUrl: "https://developers.google.com/workspace/guides/configure-mcp-servers",
    note: "Use a Desktop app client, and turn on the Gmail MCP API in the same Google Cloud project.",
    preview: true,
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    publisher: "Google",
    description: "Read and schedule events.",
    category: "Meetings",
    color: "#188038",
    transport: "http",
    url: "https://calendarmcp.googleapis.com/mcp/v1",
    auth: [
      {
        type: "oauth-client",
        clientSecret: "required",
        setupUrl: "https://console.cloud.google.com/apis/credentials",
      },
    ],
    docsUrl: "https://developers.google.com/workspace/guides/configure-mcp-servers",
    note: "Use a Desktop app client, and turn on the Calendar MCP API in the same Google Cloud project.",
    preview: true,
  },
  {
    id: "dropbox",
    name: "Dropbox",
    publisher: "Dropbox",
    description: "Find, read and organize files.",
    category: "Files",
    color: "#0061FE",
    transport: "http",
    url: "https://mcp.dropbox.com/mcp",
    auth: [
      {
        type: "oauth-client",
        clientSecret: "optional",
        setupUrl: "https://www.dropbox.com/developers/apps",
      },
    ],
    docsUrl: "https://help.dropbox.com/integrations/connect-dropbox-mcp-server",
  },
  {
    id: "box",
    name: "Box",
    publisher: "Box",
    description: "Search and read content in Box.",
    category: "Files",
    color: "#0061D5",
    transport: "http",
    url: "https://mcp.box.com",
    auth: [
      {
        type: "oauth-client",
        clientSecret: "required",
        setupUrl: "https://developer.box.com/guides/box-mcp/setup",
      },
    ],
    docsUrl: "https://developer.box.com/guides/box-mcp/setup",
    note: "A Box admin must create the app's credentials.",
  },
  {
    id: "granola",
    name: "Granola",
    publisher: "Granola",
    description: "Search meeting notes and transcripts.",
    category: "Meetings",
    color: "#2F6B3B",
    transport: "http",
    url: "https://mcp.granola.ai/mcp",
    auth: [oauth],
    docsUrl: "https://docs.granola.ai/help-center/sharing/integrations/mcp",
  },
  {
    id: "fireflies",
    name: "Fireflies",
    publisher: "Fireflies.ai",
    description: "Search meeting transcripts and summaries.",
    category: "Meetings",
    color: "#7B3FE4",
    transport: "http",
    url: "https://api.fireflies.ai/mcp",
    auth: [
      oauth,
      {
        type: "token",
        label: "API key",
        header: "Authorization",
        prefix: "Bearer ",
        setupUrl: "https://app.fireflies.ai/integrations/custom/fireflies",
      },
    ],
    docsUrl: "https://docs.fireflies.ai/getting-started/mcp-configuration",
  },
  {
    id: "zoom",
    name: "Zoom",
    publisher: "Zoom",
    description: "Find meetings, recordings and summaries.",
    category: "Meetings",
    color: "#0B5CFF",
    transport: "http",
    url: "https://mcp.zoom.us/mcp/zoom/streamable",
    auth: [
      {
        type: "oauth-client",
        clientSecret: "required",
        setupUrl: "https://marketplace.zoom.us/develop/create",
      },
    ],
    docsUrl: "https://developers.zoom.us/docs/mcp/",
    note: "In the Zoom Marketplace, create the app as a General app.",
  },
  {
    id: "stripe",
    name: "Stripe",
    publisher: "Stripe",
    description: "Look up customers, payments and invoices.",
    category: "Finance",
    color: "#635BFF",
    transport: "http",
    url: "https://mcp.stripe.com",
    auth: [oauth],
    docsUrl: "https://docs.stripe.com/mcp",
  },
];

export const mcpCatalogEntry = (id: string | undefined) =>
  id ? mcpCatalog.find((entry) => entry.id === id) : undefined;

/** The connection a catalog entry starts with, before the owner adds a token or client. */
export function catalogConnection(
  entry: McpCatalogEntry,
  auth: McpCatalogAuth,
  options: { id: string; clientId?: string },
): McpConnectionInput {
  const base = {
    id: options.id,
    name: entry.name,
    catalogId: entry.id,
    transport: entry.transport,
    url: entry.url,
  } as const;
  switch (auth.type) {
    case "oauth":
      return { ...base, auth: { type: "oauth", scopes: auth.scopes } };
    case "oauth-client":
      return {
        ...base,
        auth: {
          type: "oauth",
          clientId: options.clientId,
          scopes: auth.scopes,
          callbackPort: mcpOAuthCallbackPort,
        },
      };
    case "token":
      return { ...base, secretHeaders: [auth.header] };
  }
}
