import { googleLinkMobileOutcome } from "@substrate/contracts/integrations/google-link";

import type { RecordTarget } from "./navigation";
import { authRouteFromUrl } from "@/features/auth/navigation";
import type { WorkspaceRoute } from "@/features/workspace/apps";
import {
  appHref,
  conversationHref,
  interactionsSections,
  recordHref,
  unresolvedRecordHref,
  workspaceRoute,
  interactionProfileHref,
} from "@/features/workspace/routes";

const identifier = /^[a-zA-Z0-9_-]{1,200}$/;

function field(url: URL, name: string) {
  const value = url.searchParams.get(name);
  return value && identifier.test(value) ? value : undefined;
}

/** The web app's pages, by first path segment, and the mobile tab that shows each. */
const webApps = {
  messages: "messages",
  agents: "agents",
  tasks: "tasks",
  notifications: "inbox",
  contacts: "contacts",
  crm: "crm",
  interactions: "interactions",
  calendar: "calendar",
  tables: "tables",
  interfaces: "interfaces",
  files: "files",
} as const satisfies Record<string, WorkspaceRoute>;

function webApp(segment: string): WorkspaceRoute | undefined {
  // SAFETY: the own-property check proves that segment is one of the map's keys.
  return Object.hasOwn(webApps, segment) ? webApps[segment as keyof typeof webApps] : undefined;
}

/** An Interactions section the mobile app shows under the web's name. */
function interactionSection(section: string) {
  return interactionsSections.find((item) => item === section);
}

/** A web interactions profile ("person" or "company") opens the mobile profile screen. */
function profileHref(route: WorkspaceRoute, url: URL) {
  if (route !== "interactions") return undefined;
  const section = url.searchParams.get("section");
  const profileId = field(url, "profileId");
  if (!profileId || (section !== "person" && section !== "company")) return undefined;
  return interactionProfileHref(
    section,
    profileId,
    url.searchParams.get("tab") === "map" ? "map" : undefined,
  );
}

/** A record that the page's own parameters name, such as a task in its project. */
function pageRecord(route: WorkspaceRoute, url: URL): RecordTarget | undefined {
  const section = url.searchParams.get("section");
  const recordId = field(url, "recordId");
  switch (route) {
    case "tasks": {
      const projectId = field(url, "projectId");
      const taskId = field(url, "taskId");
      if (taskId) return { kind: "task", id: taskId, projectId };
      return projectId ? { kind: "project", id: projectId } : undefined;
    }
    case "contacts":
      if (!recordId) return undefined;
      return { kind: section === "companies" ? "company" : "contact", id: recordId };
    case "crm":
      return recordId ? { kind: "deal", id: recordId } : undefined;
    case "interactions":
      return recordId ? { kind: "interaction", id: recordId } : undefined;
    case "messages":
    case "agents":
    case "inbox":
    case "calendar":
    case "tables":
    case "interfaces":
    case "files":
    case "settings":
      return undefined;
  }
}

/** The page itself: the tab and the view parameters mobile supports. */
function pageHref(route: WorkspaceRoute, url: URL): string {
  const section = url.searchParams.get("section") ?? "";
  switch (route) {
    case "messages": {
      const conversationId = field(url, "conversationId");
      return conversationId
        ? conversationHref(conversationId, field(url, "messageId"))
        : appHref(route);
    }
    case "agents":
      return appHref(route, {
        agentId: field(url, "agentId"),
        turnId: field(url, "turnId"),
        itemId: field(url, "itemId"),
        messageId: field(url, "messageId"),
        section: section === "routines" || section === "needs-you" ? section : undefined,
      });
    case "contacts":
      return appHref(route, { section: section === "companies" ? "companies" : "people" });
    case "crm":
      return appHref(route, { section: section === "settings" ? "settings" : "deals" });
    case "interactions":
      return appHref(route, { section: interactionSection(section) });
    case "calendar":
      return appHref(route, {
        eventId: field(url, "eventId"),
        section: section === "settings" ? "settings" : undefined,
      });
    case "tables":
      return appHref(route, {
        tableId: field(url, "tableId"),
        rowId: field(url, "rowId"),
        viewId: field(url, "viewId"),
      });
    case "interfaces":
      return appHref(route, { interfaceId: field(url, "interfaceId") });
    case "files":
      return appHref(route, { folderId: field(url, "folderId") });
    case "tasks":
    case "inbox":
    case "settings":
      return appHref(route);
  }
}

function withWorkspace(href: string, workspaceId: string) {
  const url = new URL(href, "https://mobile.invalid");
  url.searchParams.set("workspaceId", workspaceId);
  return `${url.pathname}?${url.searchParams}`;
}

/** Pages outside a workspace's apps: settings and sharing invitations. */
function accountRoute(path: string): string | undefined {
  if (/^\/settings\/?$/.test(path)) return "/settings/user";
  if (/^\/(?:settings|accept-sharing)\//.test(path)) return workspaceRoute(path.replace(/\/$/, ""));
  return undefined;
}

/** The record a web link opens over its page: `record`, `contactId` or `interactionId`. */
function overlayHref(route: WorkspaceRoute, url: URL) {
  const record = field(url, "record");
  if (record) return unresolvedRecordHref(route, record);
  const interactionId = field(url, "interactionId");
  if (interactionId) return recordHref(route, { kind: "interaction", id: interactionId });
  const contactId = field(url, "contactId");
  return contactId ? recordHref(route, { kind: "contact", id: contactId }) : undefined;
}

/**
 * The mobile route for a web or `substrate-mobile:` link, or null when mobile cannot open it.
 * Workspace pages need their `workspaceId`, so the workspace gate can ask before switching.
 */
export function mobileRouteFromUrl(value: string, trustedWebOrigin?: string): string | null {
  const authRoute = authRouteFromUrl(value, trustedWebOrigin);
  if (authRoute) return authRoute;
  if (value.includes("\\") || value.length > 8192) return null;
  try {
    const local = value.startsWith("/") && !value.startsWith("//");
    const url = new URL(value, "https://mobile.invalid");
    if (url.username || url.password) return null;
    const native = url.protocol === "substrate-mobile:";
    const trusted = trustedWebOrigin && url.origin === new URL(trustedWebOrigin).origin;
    if (!local && !native && !trusted) return null;
    // A finished Google link returns without a workspace; it reopens Calendar settings.
    const linkOutcome = native ? googleLinkMobileOutcome("calendar", value) : undefined;
    if (linkOutcome) return `/calendar/settings?link=${linkOutcome}`;
    const path = native ? `/${url.hostname}${url.pathname}` : url.pathname;
    const account = accountRoute(path);
    if (account) return account;
    let route = webApp(path.replace(/^\/|\/$/g, ""));
    // The web CRM once listed companies too; they now open in Contacts.
    if (route === "crm" && url.searchParams.get("section") === "companies") route = "contacts";
    const workspaceId = field(url, "workspaceId");
    if (!route || !workspaceId) return null;
    const record = pageRecord(route, url);
    const href =
      overlayHref(route, url) ??
      profileHref(route, url) ??
      (record ? recordHref(route, record) : pageHref(route, url));
    return workspaceRoute(withWorkspace(href, workspaceId)) ?? null;
  } catch {
    return null;
  }
}
