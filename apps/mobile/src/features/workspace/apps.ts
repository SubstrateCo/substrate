import { appEnabled, isOptionalApp, type AppId } from "@substrate/contracts/apps";

/**
 * Every workspace app on the phone, in the web rail's order. `route` is the app's tab, whose stack
 * keeps the place where the person left it. Contacts has no rail entry on the web; links, search
 * and the Apps sheet open it.
 */
export const workspaceApps = [
  { id: "messages", label: "Messages", route: "messages" },
  { id: "agents", label: "Agents", route: "agents" },
  { id: "tasks", label: "Tasks", route: "tasks" },
  { id: "tables", label: "Tables", route: "tables" },
  { id: "files", label: "Files", route: "files" },
  { id: "interfaces", label: "Interfaces", route: "interfaces" },
  { id: "crm", label: "CRM", route: "crm" },
  { id: "interactions", label: "Interactions", route: "interactions" },
  { id: "calendar", label: "Calendar", route: "calendar" },
] as const satisfies readonly { id: AppId; label: string; route: string }[];

export const contactsApp = { id: "contacts", label: "Contacts", route: "contacts" } as const;
/** The web's Notifications page. The phone navigation calls it Inbox. */
export const inboxApp = { id: "inbox", label: "Inbox", route: "inbox" } as const;
export const settingsApp = { id: "settings", label: "Settings", route: "settings" } as const;

export type WorkspaceApp = (typeof workspaceApps)[number] | typeof contactsApp;
export type WorkspaceRoute =
  | WorkspaceApp["route"]
  | typeof inboxApp.route
  | typeof settingsApp.route;
export type NavTab = "messages" | "agents" | "tasks" | "inbox" | "apps";

/** The apps this workspace shows. Core apps are always on; an optional app shows once enabled. */
export function visibleApps(enabledApps: readonly AppId[] | undefined) {
  return workspaceApps.filter(({ id }) => !isOptionalApp(id) || isAppOn(enabledApps, id));
}

/** Whether an app is on. Until the settings load, only core apps count as on. */
export function isAppOn(enabledApps: readonly AppId[] | undefined, app: AppId) {
  return enabledApps ? appEnabled(enabledApps, app) : !isOptionalApp(app);
}

/** The apps in the phone tab bar, between which Search sits; Inbox and Apps follow. */
export function primaryApps(enabledApps: readonly AppId[] | undefined) {
  return visibleApps(enabledApps).filter(
    (app) => app.id === "messages" || app.id === "agents" || app.id === "tasks",
  );
}

const routes: readonly string[] = [
  ...workspaceApps.map((app) => app.route),
  contactsApp.route,
  inboxApp.route,
  settingsApp.route,
];

export function isWorkspaceRoute(value: string | undefined): value is WorkspaceRoute {
  return !!value && routes.includes(value);
}

/** The tab that shows the current screen, from the router's segments. */
export function routeFromSegments(segments: readonly string[]): WorkspaceRoute | undefined {
  const tabs = segments.indexOf("(tabs)");
  const route = tabs === -1 ? undefined : segments[tabs + 1];
  return isWorkspaceRoute(route) ? route : undefined;
}

/** The tab bar entry that shows as current. Apps without their own entry light up Apps. */
const tabRoutes = ["messages", "agents", "tasks", "inbox"] as const satisfies NavTab[];

export function navTabFor(route: WorkspaceRoute): NavTab {
  return tabRoutes.find((tab) => tab === route) ?? "apps";
}

/** The app whose screens a tab shows, for the "is disabled" notice. */
export function appForRoute(route: WorkspaceRoute): AppId | undefined {
  if (route === contactsApp.route) return contactsApp.id;
  return workspaceApps.find((app) => app.route === route)?.id;
}

export function appLabel(app: AppId) {
  if (app === contactsApp.id) return contactsApp.label;
  return workspaceApps.find((item) => item.id === app)?.label ?? "This app";
}
