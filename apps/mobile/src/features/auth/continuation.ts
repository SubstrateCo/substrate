import { workspaceRoute } from "@/features/workspace/routes";

/**
 * The workspace route to open after sign-in, or undefined. A route that names a record,
 * conversation or other private place must name its workspace, so the gate can check access.
 */
export function workspaceContinuation(value: string): string | undefined {
  const route = workspaceRoute(value);
  if (!route) return undefined;
  const url = new URL(route, "https://mobile.invalid");
  if (/^\/(?:settings|accept-sharing)\//.test(url.pathname)) return route;
  const names = [...url.searchParams.keys()].filter((name) => name !== "workspaceId");
  const scoped = url.pathname.split("/").length > 2 || names.some((name) => name !== "section");
  return scoped && !url.searchParams.has("workspaceId") ? undefined : route;
}
