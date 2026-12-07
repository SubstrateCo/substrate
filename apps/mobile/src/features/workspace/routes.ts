import { contactsApp, inboxApp, settingsApp, workspaceApps, type WorkspaceRoute } from "./apps";
import { isScreenRecord, screenRecordKinds, type RecordTarget } from "@/lib/navigation";
import type { Href } from "expo-router";

const identifierPattern = "[a-zA-Z0-9_-]{1,200}";
const identifier = new RegExp(`^${identifierPattern}$`);

export const userSettingsSections = [
  "profile",
  "invitations",
  "media",
  "notifications",
  "preferences",
] as const;
export const organizationSettingsSections = [
  "apps",
  "conversations",
  "invitations",
  "members",
  "sharing",
] as const;
export const contactsSections = ["people", "companies"] as const;
export const crmSections = ["deals", "settings"] as const;
export const interactionsSections = ["dashboard", "timeline", "people", "companies"] as const;

/** Appends the defined parameters. Callers pass identifiers or known values only. */
/**
 * The route to hand to the router. A path built here is a real route, but typed routes cannot
 * express a path assembled at runtime.
 */
export function asHref(path: string): Href {
  // SAFETY: callers pass a path from the builders or validator in this file, which are real routes.
  return path as Href;
}

function withQuery(path: string, params: Record<string, string | undefined> = {}) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (value) query.set(name, value);
  return query.size ? `${path}?${query}` : path;
}

export function appHref(route: WorkspaceRoute, params?: Record<string, string | undefined>) {
  if (route === settingsApp.route) return withQuery("/settings/user", params);
  return withQuery(`/${route}`, params);
}

/** A contact's or company's interaction profile, with its Activity record and Relationship map. */
export function interactionProfileHref(type: "person" | "company", id: string, tab?: "map") {
  return withQuery(`/interactions/profile/${type}/${id}`, { tab });
}

export function conversationHref(conversationId: string, messageId?: string) {
  return withQuery(`/messages/${conversationId}`, { messageId });
}

export function threadHref(conversationId: string, threadId: string) {
  return `/messages/${conversationId}/thread/${threadId}`;
}

/** Opens a record that the web names only by id; the record screen finds its type. */
export function unresolvedRecordHref(route: WorkspaceRoute, id: string) {
  return `/${route}/record/any/${id}`;
}

/**
 * Where a record opens. Records with a mobile screen push onto `route`, the tab that opened them,
 * so swipe-back returns there. Other records open their app with the id as a parameter.
 */
export function recordHref(route: WorkspaceRoute, target: RecordTarget) {
  if (isScreenRecord(target))
    return withQuery(`/${route}/record/${target.kind}/${target.id}`, {
      projectId: target.projectId,
    });
  switch (target.kind) {
    case "table":
      return appHref("tables", { tableId: target.id });
    case "table_row":
      return appHref("tables", { tableId: target.location, rowId: target.id });
    case "calendar_event":
      return appHref("calendar", { eventId: target.id });
    case "interface":
      return appHref("interfaces", { interfaceId: target.id });
    case "file":
      return appHref("files", { fileId: target.id, folderId: target.location });
    case "file_folder":
      return appHref("files", { folderId: target.id });
  }
}

type ParamRule = "id" | readonly string[];
type RouteRule = { path: RegExp; params?: Record<string, ParamRule> };

const id = `(?:${identifierPattern})`;
const recordRoutes = [
  ...workspaceApps.map((app) => app.route),
  contactsApp.route,
  inboxApp.route,
  settingsApp.route,
].join("|");
const routeRules: RouteRule[] = [
  { path: /^\/$/ },
  { path: /^\/messages$/ },
  { path: new RegExp(`^/messages/${id}$`), params: { messageId: "id" } },
  { path: new RegExp(`^/messages/${id}/thread/${id}$`) },
  {
    path: new RegExp(`^/(?:${recordRoutes})/record/(?:${screenRecordKinds.join("|")}|any)/${id}$`),
    params: { projectId: "id" },
  },
  {
    path: /^\/agents$/,
    params: {
      agentId: "id",
      turnId: "id",
      itemId: "id",
      messageId: "id",
      section: ["routines", "needs-you"],
    },
  },
  { path: /^\/tasks$/ },
  { path: /^\/inbox$/ },
  { path: /^\/contacts$/, params: { section: contactsSections } },
  { path: /^\/crm$/, params: { section: crmSections } },
  { path: /^\/interactions$/, params: { section: interactionsSections } },
  {
    path: new RegExp(`^/interactions/profile/(?:person|company)/${id}$`),
    params: { tab: ["activity", "map"] },
  },
  {
    path: /^\/calendar$/,
    params: { eventId: "id", section: ["calendar", "settings"], link: ["connected", "failed"] },
  },
  { path: /^\/tables$/, params: { tableId: "id", rowId: "id", viewId: "id" } },
  { path: /^\/interfaces$/, params: { interfaceId: "id" } },
  { path: /^\/files$/, params: { folderId: "id", fileId: "id" } },
  { path: /^\/search$/ },
  { path: /^\/settings\/user$/ },
  { path: new RegExp(`^/settings/user/(?:${userSettingsSections.join("|")})$`) },
  { path: /^\/settings\/organization$/ },
  { path: new RegExp(`^/settings/organization/(?:${organizationSettingsSections.join("|")})$`) },
  { path: new RegExp(`^/accept-sharing/${id}$`) },
];

function allowed(rule: ParamRule, value: string) {
  return rule === "id" ? identifier.test(value) : rule.includes(value);
}

/**
 * The workspace route a continuation or link may open, or undefined when it is not one. Every
 * route takes `workspaceId`; unknown parameters are dropped and an invalid value rejects the route.
 */
export function workspaceRoute(value: string): string | undefined {
  try {
    const url = new URL(value, "https://mobile.invalid");
    if (url.origin !== "https://mobile.invalid" || url.hash || url.username) return undefined;
    const rule = routeRules.find(({ path }) => path.test(url.pathname));
    if (!rule) return undefined;
    const query: Record<string, string> = {};
    for (const [name, paramRule] of Object.entries({
      workspaceId: "id" as const,
      ...rule.params,
    })) {
      const field = url.searchParams.get(name);
      if (field === null) continue;
      if (!allowed(paramRule, field)) return undefined;
      query[name] = field;
    }
    return withQuery(url.pathname, query);
  } catch {
    return undefined;
  }
}
