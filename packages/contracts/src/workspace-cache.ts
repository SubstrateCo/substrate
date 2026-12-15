/** Only these exact GET paths can exchange private JSON validators with the desktop. */
export const workspaceCacheHeader = "x-substrate-cache";

export const cacheDomains = ["messaging", "projects"] as const;
export type CacheDomain = (typeof cacheDomains)[number];
const paths = new Map<string, CacheDomain>([
  ["/api/v1/messaging/conversations", "messaging"],
  ["/api/v1/messaging/messages", "messaging"],
  ["/api/v1/messaging/messages/preview", "messaging"],
  ["/api/v1/messaging/messages/thread-preview", "messaging"],
  ["/api/v1/tasks/projects", "projects"],
  ["/api/v1/tasks/project", "projects"],
  ["/api/v1/tasks/task", "projects"],
  ["/api/v1/tasks/task-inspector", "projects"],
  ["/api/v1/tasks/project-archived", "projects"],
]);

export const workspaceCacheDomain = (path: string) => paths.get(path);
