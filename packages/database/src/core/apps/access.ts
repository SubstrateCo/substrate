import {
  coreAppIds,
  optionalAppIds,
  type AppId,
  type OptionalAppId,
} from "@substrate/contracts/apps";

import { AppDisabledError } from "../../errors";
import type { RepositoryContext } from "../repository-context";
import { organizationApps } from "./schema";
import { and, eq, inArray, sql } from "drizzle-orm";

export async function enabledApps(context: RepositoryContext): Promise<AppId[]> {
  const rows = await context.db
    .select({ appId: sql<AppId>`${organizationApps.appId}`.as("app_id") })
    .from(organizationApps)
    .where(
      and(
        eq(organizationApps.organizationId, context.scope.organizationId),
        eq(organizationApps.enabled, true),
        inArray(organizationApps.appId, optionalAppIds),
      ),
    );
  return [
    ...coreAppIds,
    ...optionalAppIds.filter(
      (app) => !context.scope.disabledApps?.includes(app) && rows.some((row) => row.appId === app),
    ),
  ];
}

export async function requireAppEnabled(context: RepositoryContext, app: OptionalAppId) {
  return requireAppsEnabled(context, [app]);
}

export async function requireAppsEnabled(
  context: RepositoryContext,
  apps: readonly OptionalAppId[],
) {
  if (!apps.length) return;
  const enabled = await enabledApps(context);
  if (apps.some((app) => !enabled.includes(app))) throw new AppDisabledError();
}
